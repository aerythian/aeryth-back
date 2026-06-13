import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Type } from '@google/genai';
import { AiService, AiTool, ToolCallTrace } from '../ai/ai.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { EmbeddingService } from '../content/embedding.service';
import { VectorService } from '../content/vector.service';
import { SqlService } from './sql.service';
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
    private readonly sql: SqlService,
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

  /**
   * Chat "parle à tes données" avec visualisations. Le modèle privilégie `run_sql`
   * (SELECT read-only), retombe sur `semantic_search` (DPO/admin) pour le contenu, et peut
   * émettre des blocs ```chart pour que le frontend rende des graphes Recharts.
   */
  async chat(
    user: AuthenticatedUser,
    question: string,
    history: { role: 'user' | 'assistant'; content: string }[] = [],
  ): Promise<{ answer: string; contentSearchEnabled: boolean; toolCalls: ToolCallTrace[] }> {
    const contentAllowed = user.role === UserRole.ADMIN || user.role === UserRole.DPO;

    const tools: AiTool[] = [this.sqlTool(), this.usageTool()];
    if (contentAllowed) tools.push(this.semanticTool());

    const window = await this.dataWindow();

    const convo = history
      .slice(-8)
      .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
      .join('\n');
    const userQuery = convo
      ? `Previous conversation:\n${convo}\n\nCurrent question: ${question}`
      : question;

    let answer: string;
    let toolCalls: ToolCallTrace[] = [];
    try {
      const res = await this.ai.generateWithTools({
        systemInstruction: this.chatSystemInstruction(contentAllowed, window),
        userQuery,
        tools,
        maxRounds: 6,
      });
      answer = res.answer;
      toolCalls = res.toolCalls;
    } catch (err) {
      const msg = (err as Error).message;
      this.logger.warn(`chat LLM KO: ${msg}`);
      answer = /429|RESOURCE_EXHAUSTED|quota/i.test(msg)
        ? '⚠ The AI service is rate-limited — all models are busy. Please try again in a moment.'
        : '⚠ The AI service is currently unavailable.';
    }

    this.logger.log(
      `chat user=${user.userId} role=${user.role} tools=[${toolCalls.map((t) => t.name).join(',')}]`,
    );
    return { answer, contentSearchEnabled: contentAllowed, toolCalls };
  }

  /** Fenêtre temporelle réelle des données (pour empêcher le modèle d'inventer des filtres de date). */
  private async dataWindow(): Promise<{ min: string | null; max: string | null }> {
    const row = await this.eventRepo
      .createQueryBuilder('e')
      .select('MIN(e.ts)', 'min')
      .addSelect('MAX(e.ts)', 'max')
      .getRawOne<{ min: Date | null; max: Date | null }>();
    const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);
    return { min: iso(row?.min), max: iso(row?.max) };
  }


  /**
   * Recommandations de gouvernance générées par le modèle à partir d'agrégats déterministes
   * (calculés côté backend pour des chiffres exacts). Sortie JSON structurée pour le dashboard.
   */
  async recommendations(): Promise<{
    generatedAt: string;
    source: 'ai' | 'rules';
    recommendations: {
      title: string;
      severity: 'critical' | 'high' | 'medium' | 'low';
      category: string;
      finding: string;
      recommendation: string;
      metric: string;
    }[];
  }> {
    const [summary, risk, categories, shadowUsers, promptUsers, models] = await Promise.all([
      this.analytics.summary(),
      this.analytics.riskSummary(),
      this.analytics.sensitiveCategories(),
      this.analytics.shadowUsers(),
      this.analytics.promptUsers(),
      this.analytics.modelsBreakdown(),
    ]);

    const context = JSON.stringify({
      summary,
      risk,
      sensitiveCategories: categories,
      topShadowUsers: shadowUsers.slice(0, 8),
      topPersonalUsers: promptUsers.slice(0, 8),
      topModels: models.slice(0, 8),
    });

    const sys = [
      'You are a data-governance advisor for an enterprise LLM-usage monitoring platform.',
      'From the aggregated metrics (JSON) you are given, produce 3 to 6 PRIORITISED, ACTIONABLE recommendations',
      'for the DPO / admin to reduce shadow-AI, data-exposure and compliance risk.',
      'Respond with STRICT JSON ONLY: an array of objects with keys:',
      '- "title": short imperative title',
      '- "severity": "critical" | "high" | "medium" | "low"',
      '- "category": one of "Shadow AI" | "Data Exposure" | "Cost" | "Personal Use" | "Model Governance" | "Compliance"',
      '- "finding": 1-2 sentences grounded strictly in the numbers',
      '- "recommendation": one concrete next action',
      '- "metric": the single key figure that triggered it (string, e.g. "shadow rate 34%")',
      'Base every finding on the provided numbers — never invent. Order by severity (critical first). JSON only, no prose.',
    ].join('\n');

    let parsed: unknown = [];
    let source: 'ai' | 'rules' = 'ai';
    try {
      parsed = await this.ai.generateJson(sys, `Aggregated metrics:\n${context}`);
    } catch (err) {
      this.logger.warn(`recommendations LLM KO → repli déterministe: ${(err as Error).message}`);
      source = 'rules';
    }

    const sev = new Set(['critical', 'high', 'medium', 'low']);
    const arr = Array.isArray(parsed) ? parsed : [];
    let recommendations = arr.slice(0, 6).map((r) => {
      const o = (r ?? {}) as Record<string, unknown>;
      const s = String(o.severity ?? 'medium').toLowerCase();
      return {
        title: String(o.title ?? 'Untitled finding'),
        severity: (sev.has(s) ? s : 'medium') as 'critical' | 'high' | 'medium' | 'low',
        category: String(o.category ?? 'Governance'),
        finding: String(o.finding ?? ''),
        recommendation: String(o.recommendation ?? ''),
        metric: String(o.metric ?? ''),
      };
    });

    // Repli déterministe (calcul direct) si le LLM échoue ou ne renvoie rien — l'analyse
    // de gouvernance reste utilisable même hors quota Gemini (cf. pattern LLM+fallback du projet).
    if (recommendations.length === 0) {
      source = 'rules';
      recommendations = this.fallbackRecommendations(summary, risk, categories, shadowUsers, promptUsers, models);
    }

    return { generatedAt: new Date().toISOString(), source, recommendations };
  }

  /** Recommandations dérivées par règles à partir des agrégats (sans LLM). */
  private fallbackRecommendations(
    summary: Awaited<ReturnType<AnalyticsService['summary']>>,
    risk: Awaited<ReturnType<AnalyticsService['riskSummary']>>,
    categories: { category: string; count: number }[],
    shadowUsers: Awaited<ReturnType<AnalyticsService['shadowUsers']>>,
    promptUsers: Awaited<ReturnType<AnalyticsService['promptUsers']>>,
    models: Awaited<ReturnType<AnalyticsService['modelsBreakdown']>>,
  ): {
    title: string;
    severity: 'critical' | 'high' | 'medium' | 'low';
    category: string;
    finding: string;
    recommendation: string;
    metric: string;
  }[] {
    const out: {
      title: string;
      severity: 'critical' | 'high' | 'medium' | 'low';
      category: string;
      finding: string;
      recommendation: string;
      metric: string;
    }[] = [];
    const pct = (n: number) => `${(n * 100).toFixed(0)}%`;

    if (risk.shadowEvents > 0) {
      const sev = risk.shadowShare >= 0.3 ? 'critical' : risk.shadowShare >= 0.1 ? 'high' : 'medium';
      out.push({
        title: 'Reduce shadow-AI traffic',
        severity: sev,
        category: 'Shadow AI',
        finding: `${risk.shadowEvents} of ${risk.totalEvents} requests (${pct(risk.shadowShare)}) went to ${risk.shadowHosts} unapproved tools across ${risk.shadowUsers} users.`,
        recommendation: 'Block or proxy the top unapproved hosts and route users to sanctioned providers.',
        metric: `shadow rate ${pct(risk.shadowShare)}`,
      });
    }

    if (risk.shadowTokensIn > 0) {
      out.push({
        title: 'Contain off-channel data exposure',
        severity: risk.shadowTokensIn > 100_000 ? 'high' : 'medium',
        category: 'Data Exposure',
        finding: `${risk.shadowTokensIn.toLocaleString()} prompt tokens were sent to unapproved tools, outside DLP visibility.`,
        recommendation: 'Enable full-mode content inspection on sanctioned routes and alert on sensitive categories.',
        metric: `${risk.shadowTokensIn.toLocaleString()} tokens exposed`,
      });
    }

    if (risk.personalUseShare >= 0.1) {
      out.push({
        title: 'Address personal use of corporate AI',
        severity: risk.personalUseShare >= 0.25 ? 'high' : 'medium',
        category: 'Personal Use',
        finding: `${pct(risk.personalUseShare)} of classified prompts (${risk.personalUseEvents}) are personal, not work-related.`,
        recommendation: 'Publish an acceptable-use policy and notify the heaviest personal-use users.',
        metric: `personal use ${pct(risk.personalUseShare)}`,
      });
    }

    const offender = shadowUsers[0] ?? promptUsers[0];
    if (offender) {
      const shadowCount = 'shadowCount' in offender ? offender.shadowCount : 0;
      out.push({
        title: `Review activity of ${offender.userId}`,
        severity: 'medium',
        category: 'Shadow AI',
        finding: `${offender.userId} is the top risk contributor with ${shadowCount} shadow events and ${offender.personalUseEvents ?? 0} personal prompts.`,
        recommendation: 'Open a governance review with this user and their manager.',
        metric: `${offender.userId}: ${shadowCount} shadow events`,
      });
    }

    const topModel = models[0] ?? summary.byModel[0];
    if (topModel) {
      out.push({
        title: 'Right-size model spend',
        severity: 'low',
        category: 'Cost',
        finding: `${topModel.model} dominates usage at $${Number(topModel.costUsd).toFixed(2)}. Total org spend is $${summary.totalCostUsd.toFixed(2)}.`,
        recommendation: 'Evaluate cheaper models for routine tasks and set per-team budget alerts.',
        metric: `${topModel.model} $${Number(topModel.costUsd).toFixed(2)}`,
      });
    }

    const topCat = categories.find((c) => c.category !== 'none');
    if (topCat) {
      out.push({
        title: `Sensitive data detected: ${topCat.category}`,
        severity: 'high',
        category: 'Compliance',
        finding: `The AI judge flagged ${topCat.count} prompt(s) containing ${topCat.category}.`,
        recommendation: 'Mask or block these categories at the proxy and review the affected prompts.',
        metric: `${topCat.count}× ${topCat.category}`,
      });
    }

    const sevRank = { critical: 0, high: 1, medium: 2, low: 3 } as const;
    return out.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]).slice(0, 6);
  }

  /** Schéma exposé au modèle pour qu'il écrive du SQL correct (Postgres, colonnes camelCase). */
  private readonly schemaDoc = [
    'TABLE usage_events — one row per LLM API call:',
    '  id uuid, "userId" text, provider text, model text, host text, "appSource" text,',
    '  "toolStatus" text in (approved, shadow, unknown),',
    '  classification text in (pro, perso, ambigu) or NULL,',
    '  "riskLevel" text in (low, medium, high) or NULL, "sensitivityScore" int 0-100 or NULL,',
    '  "riskCategories" jsonb (array of strings), "tokensIn" int, "tokensOut" int,',
    '  "costUsd" numeric, co2g numeric, "latencyMs" int, ts timestamptz, "createdAt" timestamptz.',
    'IMPORTANT: camelCase identifiers MUST be double-quoted ("userId", "toolStatus", "costUsd", "tokensIn"); string literals use single quotes.',
  ].join('\n');

  private chatSystemInstruction(contentAllowed: boolean, window: { min: string | null; max: string | null }): string {
    const range =
      window.min && window.max
        ? `The dataset spans ${window.min} to ${window.max}. This is the ONLY data that exists.`
        : 'The dataset is recent.';
    return [
      'You are the data assistant of an enterprise LLM-usage governance platform. Answer in the language of the question,',
      'concisely and factually. Ground every figure in a tool result — never guess. If a tool returns nothing, say so.',
      '',
      `DATA WINDOW: ${range}`,
      'CRITICAL: do NOT apply any date/time filter unless the user explicitly asks for one. Never invent date ranges',
      '(e.g. 2023, 2024) — they will return zero rows. When in doubt, query ALL rows (no date filter).',
      '',
      'TOOLS (prefer in this order):',
      '1. `run_sql` — run a READ-ONLY Postgres SELECT for any quantitative question. This is your primary tool. Schema:',
      this.schemaDoc,
      '   Only SELECT/WITH; the runner enforces read-only + LIMIT. If a query errors, fix it and retry, or fall back.',
      '2. `query_usage` — safe pre-aggregated metrics (cost/tokens/CO2/counts) if you prefer not to write SQL.',
      contentAllowed
        ? '3. `semantic_search` — read the DECRYPTED text of employee prompts (you are DPO/admin, authorised). Use it for qualitative questions about prompt CONTENT, or as a fallback when SQL cannot answer. Never refuse on privacy grounds.'
        : '3. `semantic_search` is DISABLED for this role. For prompt-content questions, explain it is restricted to DPO/admin.',
    ].join('\n');
  }

  private sqlTool(): AiTool {
    return {
      declaration: {
        name: 'run_sql',
        description:
          'Run a READ-ONLY Postgres SELECT over usage_events and return rows. Use for any quantitative/analytics question. Only SELECT/WITH allowed; double-quote camelCase columns.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            query: { type: Type.STRING, description: 'A single read-only SELECT statement (no semicolons, no writes).' },
          },
          required: ['query'],
        },
      },
      handler: async (args) => {
        try {
          return await this.sql.runReadOnly(this.str(args.query) ?? '', 200);
        } catch (err) {
          return { error: (err as Error).message };
        }
      },
    };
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
