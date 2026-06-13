import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { RawPrompt } from '../entities/raw-prompt.entity';
import { UsageEvent } from '../entities/usage-event.entity';
import { ClassifyDto } from './dto/classify.dto';
import { encrypt, decrypt } from '../common/crypto.util';
import { ModeService } from '../analytics/mode.service';
import { EmbeddingService } from './embedding.service';
import { VectorService } from './vector.service';
import { KeysService } from '../ai/keys.service';
import { AiService } from '../ai/ai.service';

/**
 * Traitement du contenu (MODE FULL uniquement). Applique la reco de stockage (PRD §5):
 *  - embedding du prompt           → pgvector (vecteur + metadata légère)
 *  - prompt brut chiffré           → Postgres (raw_prompts, table séparée, rétention courte)
 *  - classification pro/perso      → colonne sur UsageEvent (dérivé, jamais le texte)
 *
 * Défense en profondeur: re-vérifie le mode avant tout traitement. Si rgpd → refuse,
 * rien n'est stocké (kill switch FR13 respecté même si le proxy se trompe).
 */
@Injectable()
export class ContentService {
  private readonly logger = new Logger(ContentService.name);
  private readonly retentionDays: number;

  constructor(
    @InjectRepository(RawPrompt) private readonly rawRepo: Repository<RawPrompt>,
    @InjectRepository(UsageEvent) private readonly eventRepo: Repository<UsageEvent>,
    private readonly mode: ModeService,
    private readonly embedding: EmbeddingService,
    private readonly vector: VectorService,
    private readonly keys: KeysService,
    private readonly ai: AiService,
    config: ConfigService,
  ) {
    this.retentionDays = Number(config.get<string>('RAW_RETENTION_DAYS', '30'));
  }

  async classifyAndStore(dto: ClassifyDto): Promise<{
    classification: string;
    riskLevel: string | null;
    sensitivityScore: number | null;
    categories: string[] | null;
    judge: 'llm' | 'regex';
    stored: boolean;
  }> {
    // Garde-fou kill switch: si le mode effectif n'est pas full, on REFUSE.
    if (!(await this.mode.isFull('global'))) {
      throw new ForbiddenException('content-analysis désactivé (mode rgpd) — kill switch FR13');
    }

    // LLM-judge (Gemini) avec repli sur l'heuristique regex si l'appel échoue.
    let classification: string;
    let riskLevel: string | null = null;
    let sensitivityScore: number | null = null;
    let riskCategories: string[] | null = null;
    let judge: 'llm' | 'regex' = 'llm';
    try {
      const r = await this.ai.classifyRisk(dto.requestBody);
      classification = r.classification;
      riskLevel = r.riskLevel;
      sensitivityScore = r.sensitivityScore;
      riskCategories = r.categories;
    } catch (err) {
      judge = 'regex';
      classification = this.classify(dto.requestBody);
      this.logger.warn(`LLM classify KO → repli regex: ${(err as Error).message}`);
    }

    // Binding employé via la clé API (le hash prime sur un userId fourni à la main).
    const owner = dto.apiKeyHash ? await this.keys.resolveByHash(dto.apiKeyHash) : null;
    const userId = owner?.employeeId ?? dto.userId ?? null;
    const apiKeyId = owner?.apiKeyId ?? null;

    // 1) Embedding → pgvector (id = eventRef, pas de texte en metadata).
    const vector = await this.embedding.embed(dto.requestBody);
    await this.vector.upsertPromptVector({
      eventRef: dto.eventRef,
      userId,
      apiKeyId,
      embedding: vector,
      label: classification,
    });

    // 2) Prompt brut chiffré → Postgres (table séparée, rétention courte).
    const purgeAfter = new Date(Date.now() + this.retentionDays * 864e5);
    await this.rawRepo.save(
      this.rawRepo.create({
        eventRef: dto.eventRef,
        userId,
        apiKeyId,
        provider: dto.provider ?? null,
        ciphertext: encrypt(dto.requestBody),
        purgeAfter,
      }),
    );

    // 3) Classification + risque (dérivés) sur l'event metadata si on le retrouve.
    await this.eventRepo
      .update({ id: dto.eventRef }, { classification, riskLevel, sensitivityScore, riskCategories })
      .catch(() => undefined);

    this.logger.log(
      `classify eventRef=${dto.eventRef} → ${classification}/${riskLevel ?? '-'} score=${sensitivityScore ?? '-'} (${judge})`,
    );
    return { classification, riskLevel, sensitivityScore, categories: riskCategories, judge, stored: true };
  }

  /**
   * Classification perso/pro — stub heuristique pour le MVP.
   * Évolution: RAG (retrieval pgvector sur charte + golden set) + LLM-judge.
   */
  private classify(text: string): string {
    const perso =
      /\b(vacances|recette|cadeau|copine|copain|perso|personnel|week-?end|santé|médecin|vacation|recipe|gift|girlfriend|boyfriend|personal|weekend|holiday|birthday|dinner|family|doctor|health)\b/i;
    const pro =
      /\b(ticket|client|rapport|réunion|code|déploiement|facture|projet|sprint|customer|report|meeting|deploy|invoice|project|database|production|refactor|contract|revenue|api|backend|frontend|jira)\b/i;
    if (perso.test(text) && !pro.test(text)) return 'perso';
    if (pro.test(text)) return 'pro';
    return 'ambigu';
  }

  /** Purge des prompts bruts expirés (rétention) — appelable par cron. */
  async purgeExpired(): Promise<number> {
    const res = await this.rawRepo
      .createQueryBuilder()
      .delete()
      .where('purgeAfter < now()')
      .execute();
    return res.affected ?? 0;
  }

  /**
   * Lecture DÉCHIFFRÉE d'un prompt (accès DPO/audit — sensible).
   * Renvoie le texte en clair. À tracer en prod (qui a lu quoi).
   */
  async readRaw(eventRef: string): Promise<{ eventRef: string; userId: string | null; prompt: string } | null> {
    const row = await this.rawRepo.findOne({ where: { eventRef } });
    if (!row) return null;
    return { eventRef: row.eventRef, userId: row.userId, prompt: decrypt(row.ciphertext) };
  }

  /** Liste des derniers prompts déchiffrés (accès DPO/audit). */
  async listRaw(limit = 20): Promise<{ eventRef: string; userId: string | null; provider: string | null; prompt: string; createdAt: Date }[]> {
    const rows = await this.rawRepo.find({ order: { createdAt: 'DESC' }, take: limit });
    return rows.map((r) => ({
      eventRef: r.eventRef,
      userId: r.userId,
      provider: r.provider,
      prompt: decrypt(r.ciphertext),
      createdAt: r.createdAt,
    }));
  }

  /** Effacement RGPD: supprime tout contenu brut + vecteurs d'un user. */
  async eraseUser(userId: string): Promise<void> {
    const rows = await this.rawRepo.find({ where: { userId } });
    await this.vector.deleteByRefs(rows.map((r) => r.eventRef));
    await this.rawRepo.delete({ userId });
  }
}
