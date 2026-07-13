import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';
import { UsageEvent } from '../entities/usage-event.entity';
import { User } from '../entities/user.entity';

/**
 * Couche de PRÉSENTATION pour le frontend (lecture seule). Met en forme les usage_events
 * dans les shapes exacts attendus par le dashboard (cf. frontend/lib/types.ts).
 *
 * SÉPARÉE d'AnalyticsService à dessein: Analytics = ingestion/écriture DB + gouvernance,
 * Dashboard = agrégation/lecture pour l'UI. On ne touche jamais au chemin d'écriture ici.
 *
 * Champs non captés par le modèle d'event (conversations, risque, longueur de prompt) sont
 * dérivés via des proxies documentés — jamais des valeurs inventées en dur.
 */

/** Réponses calquées sur frontend/lib/types.ts. */
export interface DashboardStats {
  activeUsers: number;
  totalPrompts: number;
  totalConversations: number;
  modelsUsed: number;
  sensitivePrompts: number;
  riskScore: number;
}
export interface UsageMetric {
  date: string; // YYYY-MM-DD
  prompts: number;
  conversations: number;
  users: number;
  tokens: number;
}
export interface ModelUsage {
  model: string;
  provider: string;
  requests: number;
  users: number;
  share: number; // %
  trend: number[]; // requêtes/jour sur la fenêtre
}
export interface DashboardUser {
  id: string;
  name: string;
  email: string;
  team: string;
  riskScore: number;
  lastActivity: string;
  activeDays: number;
  totalPrompts: number;
  totalConversations: number;
  avgPromptLength: number; // non capté → 0
  avgSessionLength: number; // non capté → 0
}

// Clé de "session" = utilisateur + heure (proxy de conversation, faute d'un id de session).
const SESSION_KEY = `(e."userId" || ':' || to_char(date_trunc('hour', e.ts), 'YYYYMMDDHH24'))`;
const TOKENS = 'COALESCE(e."tokensIn",0) + COALESCE(e."tokensOut",0)';

@Injectable()
export class DashboardService {
  constructor(
    @InjectRepository(UsageEvent) private readonly events: Repository<UsageEvent>,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  /** KPI cards. */
  async stats(days = 30, orgId: string | null, userIds: string[] | null): Promise<DashboardStats> {
    const since = this.sinceDate(days);
    const qb = this.events
      .createQueryBuilder('e')
      .select('COUNT(*)', 'prompts')
      .addSelect('COUNT(DISTINCT e."userId")', 'users')
      .addSelect('COUNT(DISTINCT e.model)', 'models')
      .addSelect(`COUNT(DISTINCT ${SESSION_KEY})`, 'conversations')
      .addSelect(`COUNT(*) FILTER (WHERE e.classification = 'perso')`, 'sensitive')
      .where('e.ts >= :since', { since });
    this.scope(qb, orgId, userIds);
    const row = await qb.getRawOne<{ prompts: string; users: string; models: string; conversations: string; sensitive: string }>();

    const totalPrompts = Number(row?.prompts ?? 0);
    const sensitivePrompts = Number(row?.sensitive ?? 0);
    return {
      activeUsers: Number(row?.users ?? 0),
      totalPrompts,
      totalConversations: Number(row?.conversations ?? 0),
      modelsUsed: Number(row?.models ?? 0),
      sensitivePrompts,
      riskScore: totalPrompts > 0 ? Math.round((sensitivePrompts / totalPrompts) * 100) : 0,
    };
  }

  /** Série journalière (UsageChart). Gaps comblés à 0 pour une courbe continue. */
  async usage(days = 30, orgId: string | null, userIds: string[] | null): Promise<UsageMetric[]> {
    const since = this.sinceDate(days);
    const qb = this.events
      .createQueryBuilder('e')
      .select("to_char(date_trunc('day', e.ts), 'YYYY-MM-DD')", 'date')
      .addSelect('COUNT(*)', 'prompts')
      .addSelect('COUNT(DISTINCT e."userId")', 'users')
      .addSelect(`COUNT(DISTINCT ${SESSION_KEY})`, 'conversations')
      .addSelect(`COALESCE(SUM(${TOKENS}),0)`, 'tokens')
      .where('e.ts >= :since', { since });
    this.scope(qb, orgId, userIds);
    const rows = await qb
      .groupBy("date_trunc('day', e.ts)")
      .getRawMany<{ date: string; prompts: string; users: string; conversations: string; tokens: string }>();

    const byDate = new Map(rows.map((r) => [r.date, r]));
    return this.dateRange(days).map((date) => {
      const r = byDate.get(date);
      return {
        date,
        prompts: Number(r?.prompts ?? 0),
        conversations: Number(r?.conversations ?? 0),
        users: Number(r?.users ?? 0),
        tokens: Number(r?.tokens ?? 0),
      };
    });
  }

  /** Répartition par modèle (ModelDistribution) + sparkline trend par jour. */
  async models(days = 30, orgId: string | null, userIds: string[] | null): Promise<ModelUsage[]> {
    const since = this.sinceDate(days);
    const totalsQb = this.events
      .createQueryBuilder('e')
      .select('e.model', 'model')
      .addSelect('e.provider', 'provider')
      .addSelect('COUNT(*)', 'requests')
      .addSelect('COUNT(DISTINCT e."userId")', 'users')
      .where('e.ts >= :since', { since })
      .andWhere('e.model IS NOT NULL');
    this.scope(totalsQb, orgId, userIds);
    const totals = await totalsQb
      .groupBy('e.model')
      .addGroupBy('e.provider')
      .orderBy('requests', 'DESC')
      .getRawMany<{ model: string; provider: string; requests: string; users: string }>();

    const grandTotal = totals.reduce((s, r) => s + Number(r.requests), 0) || 1;

    // Trend journalier par modèle (une requête, regroupée en mémoire).
    const trendsQb = this.events
      .createQueryBuilder('e')
      .select('e.model', 'model')
      .addSelect("to_char(date_trunc('day', e.ts), 'YYYY-MM-DD')", 'date')
      .addSelect('COUNT(*)', 'count')
      .where('e.ts >= :since', { since })
      .andWhere('e.model IS NOT NULL');
    this.scope(trendsQb, orgId, userIds);
    const trendRows = await trendsQb
      .groupBy('e.model')
      .addGroupBy("date_trunc('day', e.ts)")
      .getRawMany<{ model: string; date: string; count: string }>();

    const range = this.dateRange(days);
    const trendByModel = new Map<string, Map<string, number>>();
    for (const r of trendRows) {
      if (!trendByModel.has(r.model)) trendByModel.set(r.model, new Map());
      trendByModel.get(r.model)!.set(r.date, Number(r.count));
    }

    return totals.map((r) => {
      const perDay = trendByModel.get(r.model) ?? new Map<string, number>();
      return {
        model: r.model,
        provider: this.toProvider(r.provider, r.model),
        requests: Number(r.requests),
        users: Number(r.users),
        share: Math.round((Number(r.requests) / grandTotal) * 1000) / 10,
        trend: range.map((d) => perDay.get(d) ?? 0),
      };
    });
  }

  /** Top utilisateurs (TopUsersTable), enrichis depuis la table users si l'id correspond. */
  async topUsers(days = 30, limit = 10, orgId: string | null, userIds: string[] | null): Promise<DashboardUser[]> {
    const since = this.sinceDate(days);
    const eventsQb = this.events
      .createQueryBuilder('e')
      .select('e."userId"', 'userId')
      .addSelect('COUNT(*)', 'prompts')
      .addSelect('COUNT(DISTINCT DATE(e.ts))', 'activeDays')
      .addSelect(`COUNT(DISTINCT ${SESSION_KEY})`, 'conversations')
      .addSelect('MAX(e.ts)', 'lastActivity')
      .addSelect(`COUNT(*) FILTER (WHERE e.classification = 'perso')`, 'sensitive')
      .where('e.ts >= :since', { since })
      .andWhere('e."userId" IS NOT NULL');
    this.scope(eventsQb, orgId, userIds);
    const rows = await eventsQb
      .groupBy('e."userId"')
      .orderBy('prompts', 'DESC')
      .limit(Math.min(Math.max(limit, 1), 100))
      .getRawMany<{
        userId: string;
        prompts: string;
        activeDays: string;
        conversations: string;
        lastActivity: string;
        sensitive: string;
      }>();

    // Enrichissement identité: les events référencent l'id (uuid) ou l'email du user.
    // u.id est un uuid → ne comparer que les valeurs au format uuid (sinon cast Postgres KO).
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const ids = rows.map((r) => r.userId);
    const uuidIds = ids.filter((x) => uuidRe.test(x));
    let userRows: User[] = [];
    if (ids.length) {
      const qb = this.users.createQueryBuilder('u').where('u.orgId = :orgId', { orgId });
      if (uuidIds.length) {
        qb.andWhere('(u.email IN (:...ids) OR u.id IN (:...uuidIds))', { ids, uuidIds });
      } else {
        qb.andWhere('u.email IN (:...ids)', { ids });
      }
      userRows = await qb.getMany();
    }
    const lookup = new Map<string, User>();
    for (const u of userRows) {
      if (u.id) lookup.set(u.id, u);
      if (u.email) lookup.set(u.email, u);
    }

    return rows.map((r) => {
      const u = lookup.get(r.userId);
      const prompts = Number(r.prompts);
      const sensitive = Number(r.sensitive);
      const name = u ? `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.email : r.userId;
      const meta = (u?.metadata ?? {}) as Record<string, unknown>;
      const team = typeof meta.team === 'string' ? meta.team : typeof meta.department === 'string' ? meta.department : '';
      return {
        id: u?.id ?? r.userId,
        name,
        email: u?.email ?? '',
        team,
        riskScore: prompts > 0 ? Math.round((sensitive / prompts) * 100) : 0,
        lastActivity: new Date(r.lastActivity).toISOString(),
        activeDays: Number(r.activeDays),
        totalPrompts: prompts,
        totalConversations: Number(r.conversations),
        avgPromptLength: 0,
        avgSessionLength: 0,
      };
    });
  }

  // --- helpers ---

  /** Every dashboard query is tenant-scoped; no org is a fail-closed empty result. */
  private scope(qb: SelectQueryBuilder<UsageEvent>, orgId: string | null, userIds: string[] | null): void {
    if (!orgId) {
      qb.andWhere('1 = 0');
      return;
    }
    qb.andWhere('e.orgId = :orgId', { orgId });
    if (userIds !== null) {
      if (userIds.length === 0) qb.andWhere('1 = 0');
      else qb.andWhere('e."userId" IN (:...userIds)', { userIds });
    }
  }

  private sinceDate(days: number): Date {
    const d = Math.min(Math.max(days, 1), 365);
    return new Date(Date.now() - d * 86_400_000);
  }

  private dateRange(days: number): string[] {
    const d = Math.min(Math.max(days, 1), 365);
    const out: string[] = [];
    for (let i = d - 1; i >= 0; i--) {
      out.push(new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10));
    }
    return out;
  }

  /** Mappe le provider stocké (anthropic…) / le nom de modèle vers l'enum frontend. */
  private toProvider(raw: string | null, model: string | null): string {
    const p = (raw ?? '').toLowerCase();
    const m = (model ?? '').toLowerCase();
    if (p.includes('anthropic') || m.includes('claude')) return 'Anthropic';
    if (p.includes('openai') || m.includes('gpt') || /(^|[^a-z])o\d/.test(m)) return 'OpenAI';
    if (p.includes('google') || m.includes('gemini') || m.includes('gemma')) return 'Google';
    if (p.includes('mistral')) return 'Mistral';
    if (p.includes('deepseek')) return 'DeepSeek';
    return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : 'Unknown';
  }
}
