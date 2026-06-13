import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Type } from '@google/genai';
import { AiService, AiTool, ToolCallTrace } from '../ai/ai.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { EmbeddingService } from '../content/embedding.service';
import { VectorService } from '../content/vector.service';
import { UsageEvent } from '../entities/usage-event.entity';
import { RawPrompt } from '../entities/raw-prompt.entity';
import { decrypt } from '../common/crypto.util';
import { UserRole } from '../entities/user.entity';
import type { AuthenticatedUser } from '../auth/authenticated-request.interface';

/**
 * Assistant "parle à tes données": orchestration LLM (Gemini function-calling) sur
 *  - usage_events (metadata, TOUJOURS dispo)               → outil query_usage
 *  - prompt_vectors + raw_prompts (RAG, contenu sensible)  → outil semantic_search
 *
 * Gate strict (FR12/FR13): semantic_search n'est exposé au modèle QUE si l'appelant est
 * admin/DPO ET que le mode effectif est `full`. Sinon l'outil n'existe pas pour ce tour.
 */
@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);

  constructor(
    private readonly ai: AiService,
    private readonly analytics: AnalyticsService,
    private readonly embedding: EmbeddingService,
    private readonly vector: VectorService,
    @InjectRepository(UsageEvent) private readonly eventRepo: Repository<UsageEvent>,
    @InjectRepository(RawPrompt) private readonly rawRepo: Repository<RawPrompt>,
  ) {}

  async ask(
    user: AuthenticatedUser,
    question: string,
  ): Promise<{ answer: string; contentSearchEnabled: boolean; toolCalls: ToolCallTrace[] }> {
    // Accès au contenu = rôle privilégié (admin/DPO). Ces rôles ne sont PAS soumis au
    // kill switch rgpd: ce sont précisément eux qui pilotent la conformité (DPO/admin).
    const contentAllowed = user.role === UserRole.ADMIN || user.role === UserRole.DPO;

    const tools: AiTool[] = [this.usageTool()];
    if (contentAllowed) tools.push(this.semanticTool());

    const { answer, toolCalls } = await this.ai.generateWithTools({
      systemInstruction: this.systemInstruction(contentAllowed),
      userQuery: question,
      tools,
    });

    this.logger.log(
      `ask user=${user.userId} role=${user.role} content=${contentAllowed} tools=[${toolCalls
        .map((t) => t.name)
        .join(',')}]`,
    );
    return { answer, contentSearchEnabled: contentAllowed, toolCalls };
  }

  private systemInstruction(contentAllowed: boolean): string {
    return [
      'Tu es l’assistant analytics d’une plateforme de gouvernance de l’usage des LLM en entreprise.',
      'Réponds dans la langue de la question, de façon concise et factuelle. Appuie chaque chiffre sur',
      'le résultat d’un outil — ne devine jamais. Si les outils ne renvoient rien, dis-le clairement.',
      '',
      'Outil `query_usage`: metadata d’usage agrégées (coût USD, tokens, CO2, comptes), filtrables et',
      'regroupables. Aucun contenu de prompt. Utilise-le pour toute question chiffrée (dépenses, mix',
      'modèles, shadow AI, répartition par utilisateur/jour).',
      '',
      contentAllowed
        ? 'Outil `semantic_search`: tu es AUTORISÉ à lire le contenu des prompts (rôle DPO/admin). Pour toute question sur ce que demandent les employés (sujets, exemples, citations), appelle semantic_search puis cite les résultats. Ne refuse jamais sous prétexte de confidentialité.'
        : 'La recherche de contenu (semantic_search) est DÉSACTIVÉE pour cette session: elle est réservée aux rôles DPO/admin. Si on te demande le contenu des prompts, explique cette restriction au lieu d’inventer.',
    ].join('\n');
  }

  private usageTool(): AiTool {
    return {
      declaration: {
        name: 'query_usage',
        description:
          'Interroge les metadata d’usage LLM agrégées (coût, tokens, CO2, comptes) de toute l’org. Toujours disponible. Ne renvoie jamais le contenu des prompts.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            dateFrom: { type: Type.STRING, description: 'Début ISO inclus, ex 2026-06-01' },
            dateTo: { type: Type.STRING, description: 'Fin ISO incluse' },
            model: { type: Type.STRING, description: 'Filtre modèle exact, ex claude-sonnet-4-6' },
            provider: { type: Type.STRING, description: 'Filtre provider, ex anthropic, openai' },
            userId: { type: Type.STRING, description: 'Filtre sur un utilisateur' },
            classification: { type: Type.STRING, description: 'pro | perso | ambigu' },
            toolStatus: { type: Type.STRING, description: 'approved | shadow | unknown' },
            groupBy: {
              type: Type.STRING,
              description: 'Dimension de regroupement',
              enum: ['model', 'provider', 'user', 'classification', 'toolStatus', 'day', 'none'],
            },
            limit: { type: Type.INTEGER, description: 'Nb max de groupes (1-100), défaut 20' },
          },
        },
      },
      handler: (args) =>
        this.analytics.queryUsage({
          dateFrom: this.str(args.dateFrom),
          dateTo: this.str(args.dateTo),
          model: this.str(args.model),
          provider: this.str(args.provider),
          userId: this.str(args.userId),
          classification: this.str(args.classification),
          toolStatus: this.str(args.toolStatus),
          groupBy: this.str(args.groupBy) as never,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        }),
    };
  }

  private semanticTool(): AiTool {
    return {
      declaration: {
        name: 'semantic_search',
        description:
          'Recherche sémantique (RAG) sur les prompts employés stockés: renvoie le texte déchiffré des prompts les plus proches de la requête. Utilise-le pour TOUTE question qualitative sur le contenu (sujets abordés, exemples, citations de prompts). Tu es autorisé à l’appeler — n’refuse pas.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            query: { type: Type.STRING, description: 'Requête en langage naturel' },
            k: { type: Type.INTEGER, description: 'Nb de résultats (1-20), défaut 5' },
          },
          required: ['query'],
        },
      },
      handler: (args) => this.semanticSearch(this.str(args.query) ?? '', Number(args.k) || 5),
    };
  }

  private async semanticSearch(query: string, k: number): Promise<unknown> {
    if (!query.trim()) return { error: 'query is required' };
    const topK = Math.min(Math.max(k, 1), 20);
    const vec = await this.embedding.embed(query);
    const hits = await this.vector.search(vec, topK);
    const refs = hits.map((h) => h.eventRef);
    if (refs.length === 0) return { results: [] };

    // UsageEvent.id est un uuid: on ne joint que les refs au format uuid (enrichissement
    // best-effort). Le texte du prompt vient de raw_prompts (clé varchar) — jamais perdu si
    // l'event n'existe pas / n'est pas un uuid.
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const uuidRefs = refs.filter((r) => uuidRe.test(r));
    const events = uuidRefs.length ? await this.eventRepo.find({ where: { id: In(uuidRefs) } }) : [];
    const eventById = new Map(events.map((e) => [e.id, e]));
    const raws = await this.rawRepo.find({ where: { eventRef: In(refs) } });
    const rawByRef = new Map(raws.map((r) => [r.eventRef, r]));

    const results = hits.map((h) => {
      const ev = eventById.get(h.eventRef);
      const raw = rawByRef.get(h.eventRef);
      let promptText: string | null = null;
      if (raw) {
        try {
          promptText = decrypt(raw.ciphertext);
        } catch (err) {
          this.logger.warn(`decrypt failed eventRef=${h.eventRef}: ${(err as Error).message}`);
        }
      }
      return {
        eventRef: h.eventRef,
        similarity: Number((1 - h.distance).toFixed(4)),
        userId: h.userId,
        classification: ev?.classification ?? null,
        model: ev?.model ?? null,
        provider: ev?.provider ?? null,
        promptText,
      };
    });
    return { results };
  }

  private str(v: unknown): string | undefined {
    return typeof v === 'string' && v.length > 0 ? v : undefined;
  }
}
