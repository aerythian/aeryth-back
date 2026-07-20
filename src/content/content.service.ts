import { ForbiddenException, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { RawPrompt } from '../entities/raw-prompt.entity';
import { UsageEvent } from '../entities/usage-event.entity';
import { Member } from '../entities/member.entity';
import { ApiKey } from '../entities/api-key.entity';
import { RawPromptAccess } from '../entities/raw-prompt-access.entity';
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
export class ContentService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ContentService.name);
  private readonly retentionDays: number;
  private readonly purgeIntervalMs: number;
  private purgeTimer: NodeJS.Timeout | null = null;

  constructor(
    @InjectRepository(RawPrompt) private readonly rawRepo: Repository<RawPrompt>,
    @InjectRepository(RawPromptAccess) private readonly accessRepo: Repository<RawPromptAccess>,
    @InjectRepository(UsageEvent) private readonly eventRepo: Repository<UsageEvent>,
    private readonly mode: ModeService,
    private readonly embedding: EmbeddingService,
    private readonly vector: VectorService,
    private readonly keys: KeysService,
    private readonly ai: AiService,
    config: ConfigService,
  ) {
    this.retentionDays = Number(config.get<string>('RAW_RETENTION_DAYS', '30'));
    this.purgeIntervalMs = Math.max(Number(config.get<string>('RAW_PURGE_INTERVAL_MS', String(60 * 60 * 1000))), 60_000);
  }

  onApplicationBootstrap(): void {
    void this.purgeExpired().catch((error: Error) => this.logger.error(`raw prompt purge failed: ${error.message}`));
    this.purgeTimer = setInterval(() => {
      void this.purgeExpired().catch((error: Error) => this.logger.error(`raw prompt purge failed: ${error.message}`));
    }, this.purgeIntervalMs);
    this.purgeTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.purgeTimer) clearInterval(this.purgeTimer);
  }

  async classifyAndStore(dto: ClassifyDto): Promise<{
    classification: string;
    riskLevel: string | null;
    sensitivityScore: number | null;
    categories: string[] | null;
    judge: 'llm' | 'regex';
    stored: boolean;
  }> {
    // Organization identity comes only from the trusted API-key binding, never caller input.
    const owner = dto.apiKeyHash ? await this.keys.resolveByHash(dto.apiKeyHash) : null;

    // Both the global kill switch and the organization must opt in.
    if (!(await this.mode.isContentAnalysisEnabled(owner?.orgId ?? null))) {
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
      .update({ eventRef: dto.eventRef }, { classification, riskLevel, sensitivityScore, riskCategories })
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
  async readRaw(
    orgId: string | null,
    actorUserId: string,
    eventRef: string,
  ): Promise<{ eventRef: string; userId: string | null; prompt: string } | null> {
    const row = await this.rawScope(orgId)
      .andWhere('r."eventRef" = :eventRef', { eventRef })
      .getOne();
    if (!row) return null;
    await this.recordAccess(orgId, actorUserId, 'read', row.eventRef);
    return { eventRef: row.eventRef, userId: row.userId, prompt: decrypt(row.ciphertext) };
  }

  /** Liste des derniers prompts déchiffrés (accès DPO/audit). */
  async listRaw(
    orgId: string | null,
    actorUserId: string,
    limit = 20,
  ): Promise<{ eventRef: string; userId: string | null; provider: string | null; prompt: string; createdAt: Date }[]> {
    const rows = await this.rawScope(orgId)
      .orderBy('r.createdAt', 'DESC')
      .take(Math.min(Math.max(limit, 1), 100))
      .getMany();
    if (orgId) await this.recordAccess(orgId, actorUserId, 'list', null);
    return rows.map((r) => ({
      eventRef: r.eventRef,
      userId: r.userId,
      provider: r.provider,
      prompt: decrypt(r.ciphertext),
      createdAt: r.createdAt,
    }));
  }

  /**
   * Scopes raw prompts before their ciphertext is ever read/decrypted. RawPrompt predates
   * orgId, so ownership is resolved from the linked API key, member attribution, or the
   * canonical non-nominative machine identity (`member:<accountId>`). Unknown ownership
   * is intentionally excluded.
   */
  private rawScope(orgId: string | null) {
    const qb = this.rawRepo
      .createQueryBuilder('r')
      .leftJoin(Member, 'm', 'm.id::text = r."userId"')
      .leftJoin(ApiKey, 'k', 'k.id = r."apiKeyId"');

    if (!orgId) return qb.where('1 = 0');
    return qb.where(
      '(m."accountId" = :orgId OR k."orgId" = :orgId OR r."userId" = :machineId)',
      { orgId, machineId: `member:${orgId}` },
    );
  }

  private async recordAccess(orgId: string | null, actorUserId: string, action: 'read' | 'list', eventRef: string | null): Promise<void> {
    if (!orgId) return;
    await this.accessRepo.save(this.accessRepo.create({ orgId, actorUserId, action, eventRef }));
  }

  /**
   * Recherche sémantique sur les prompts capturés (MODE FULL). Embedding de la requête →
   * plus proches voisins pgvector → enrichi avec metadata d'event + texte déchiffré.
   * Accès DPO/audit (sensible): renvoie le contenu en clair. JWT requis côté controller.
   */
  async semanticSearch(
    query: string,
    k = 10,
    userId?: string | null,
    orgId?: string | null,
  ): Promise<{
    query: string;
    results: {
      eventRef: string;
      userId: string | null;
      similarity: number;
      text: string | null;
      classification: string | null;
      riskLevel: string | null;
      sensitivityScore: number | null;
      categories: string[] | null;
      model: string | null;
      provider: string | null;
      tokensIn: number | null;
      ts: Date | null;
    }[];
  }> {
    const embedding = await this.embedding.embed(query);
    const hits = await this.vector.search(
      embedding,
      Math.min(Math.max(k, 1), 50),
      userId ?? null,
      orgId ?? null,
    );
    if (hits.length === 0) return { query, results: [] };

    const refs = hits.map((h) => h.eventRef);
    const [events, raws] = await Promise.all([
      this.eventRepo.findBy({ id: In(refs) }),
      this.rawRepo.findBy({ eventRef: In(refs) }),
    ]);
    const eventMap = new Map(events.map((e) => [e.id, e]));
    const rawMap = new Map(raws.map((r) => [r.eventRef, r]));

    const results = hits.map((h) => {
      const e = eventMap.get(h.eventRef);
      const raw = rawMap.get(h.eventRef);
      return {
        eventRef: h.eventRef,
        userId: h.userId ?? e?.userId ?? raw?.userId ?? null,
        similarity: Math.max(0, 1 - Number(h.distance)),
        text: raw ? decrypt(raw.ciphertext) : null,
        classification: e?.classification ?? null,
        riskLevel: e?.riskLevel ?? null,
        sensitivityScore: e?.sensitivityScore ?? null,
        categories: e?.riskCategories ?? null,
        model: e?.model ?? null,
        provider: e?.provider ?? raw?.provider ?? null,
        tokensIn: e?.tokensIn ?? null,
        ts: e?.ts ?? raw?.createdAt ?? null,
      };
    });

    return { query, results };
  }

  /** Effacement RGPD: supprime tout contenu brut + vecteurs d'un user. */
  async eraseUser(userId: string): Promise<void> {
    const rows = await this.rawRepo.find({ where: { userId } });
    await this.vector.deleteByRefs(rows.map((r) => r.eventRef));
    await this.rawRepo.delete({ userId });
  }
}
