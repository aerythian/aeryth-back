import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Raw, Repository } from 'typeorm';
import { UsageEvent } from '../entities/usage-event.entity';
import { Member } from '../entities/member.entity';
import { IngestEventDto } from './dto/ingest-event.dto';
import { IngestKeyEventDto } from './dto/ingest-key-event.dto';
import { IngestionKey } from '../entities/ingestion-key.entity';
import { providerForModel } from '../common/pricing.util';
import { PricingService } from '../catalog/pricing.service';
import { CatalogService } from '../catalog/catalog.service';
import { KeysService } from '../ai/keys.service';

/** Filtres typés pour l'interrogation des metadata d'usage (alternative sûre au text-to-SQL). */
export interface UsageQuery {
  dateFrom?: string;
  dateTo?: string;
  model?: string;
  provider?: string;
  userId?: string;
  classification?: string;
  toolStatus?: string;
  groupBy?: 'model' | 'provider' | 'user' | 'classification' | 'toolStatus' | 'day' | 'none';
  limit?: number;
}

/** Colonnes de regroupement autorisées (allowlist anti-injection). */
const GROUP_BY_COLUMNS: Record<string, string> = {
  model: 'e.model',
  provider: 'e.provider',
  user: 'e.userId',
  classification: 'e.classification',
  toolStatus: 'e.toolStatus',
  day: "date_trunc('day', e.ts)",
};

type EvaluationGroup = 'total' | 'model' | 'workspace' | 'workload' | 'domain';

interface EvaluationAggregate {
  group: EvaluationGroup;
  name: string | null;
  requests: string;
  exceptions: string;
  sensitive: string;
  costUsd: string;
}

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectRepository(UsageEvent)
    private readonly repo: Repository<UsageEvent>,
    @InjectRepository(Member)
    private readonly members: Repository<Member>,
    private readonly keys: KeysService,
    private readonly pricing: PricingService,
    private readonly catalog?: CatalogService,
  ) {}

  /**
   * Attribution ids (member ids) belonging to a caller, resolved by their email
   * within their org. Used to confine non-privileged users to their own data —
   * derived server-side from the JWT, never trusted from the client.
   */
  async resolveSelfIds(orgId: string | null, email: string | null): Promise<string[]> {
    if (!orgId || !email) return [];
    const mine = await this.members.find({
      where: { accountId: orgId, email: Raw((column) => `LOWER(${column}) = LOWER(:email)`, { email }) },
    });
    return mine.map((m) => m.id);
  }

  /**
   * Résout l'org (account) propriétaire d'un event depuis le userId résolu par le proxy.
   * Nos clés d'ingestion attribuent `userId = memberId` → member.accountId = org.
   * Renvoie null si non résolu (event non rattaché à une org).
   */
  private async resolveOrgId(userId: string | null): Promise<string | null> {
    if (!userId) return null;
    // Clé machine (non nominative) : userId = "member:<accountId>" → org directe.
    if (userId.startsWith('member:')) return userId.slice('member:'.length) || null;
    // Clé nominative : userId = memberId → member.accountId = org.
    const member = await this.members.findOne({ where: { id: userId } });
    return member?.accountId ?? null;
  }

  /** Applique le cloisonnement org sur une requête events. orgId requis pour tout read dashboard. */
  private scope(
    qb: ReturnType<Repository<UsageEvent>['createQueryBuilder']>,
    orgId: string | null,
    userIds?: string[] | null,
  ): ReturnType<Repository<UsageEvent>['createQueryBuilder']> {
    // Pas d'org → ne rien renvoyer (jamais de fuite cross-org).
    if (!orgId) return qb.andWhere('1 = 0');
    qb.andWhere('e.orgId = :orgId', { orgId });
    // Filtre équipe optionnel : restreint aux events des membres fournis (dashboard par team).
    if (userIds != null) {
      if (userIds.length === 0) return qb.andWhere('1 = 0');
      qb.andWhere('e.userId IN (:...teamUserIds)', { teamUserIds: userIds });
    }
    return qb;
  }

  /** Ingère un event metadata du proxy. Calcule coût + CO2 ici (tarifs DB / OpenRouter). */
  async ingest(dto: IngestEventDto): Promise<UsageEvent> {
    if (dto.eventRef) {
      const existing = await this.repo.findOne({ where: { eventRef: dto.eventRef } });
      if (existing) return existing;
    }
    // Binding employé via la clé API. Le hash prime sur un userId fourni à la main.
    const owner = dto.apiKeyHash ? await this.keys.resolveByHash(dto.apiKeyHash) : null;

    // Cloisonnement org : on résout l'account propriétaire depuis l'identité attribuée
    // (userId = memberId pour nos clés d'ingestion). Sans ça les events fuient cross-org.
    const resolvedUserId = owner?.employeeId ?? dto.userId ?? null;
    const orgId = owner?.orgId ?? (await this.resolveOrgId(resolvedUserId));
    return this.recordUsage(dto, orgId, resolvedUserId, owner?.apiKeyId ?? null);
  }

  /** The gateway supplies a trusted actor directly; both channels use the organization's catalog. */
  async recordUsage(dto: IngestEventDto, orgId: string | null, userId: string | null, apiKeyId: string | null = null) {
    const toolStatus = this.catalog
      ? await this.catalog.classifyUsage(orgId, {
          provider: dto.provider ?? null,
          model: dto.model ?? null,
          host: dto.host,
          detectedStatus: dto.toolStatus,
        })
      : dto.toolStatus;
    const cost = this.pricing.computeCostUsd(dto.model ?? null, dto.tokensIn ?? null, dto.tokensOut ?? null);
    const co2 = this.pricing.computeCo2g(dto.model ?? null, dto.tokensIn ?? null, dto.tokensOut ?? null);

    const event = this.repo.create({
      eventRef: dto.eventRef ?? null,
      orgId,
      userId,
      apiKeyId,
      appSource: dto.appSource ?? null,
      provider: dto.provider ?? null,
      toolStatus,
      model: dto.model ?? null,
      tokensIn: dto.tokensIn ?? null,
      tokensOut: dto.tokensOut ?? null,
      costUsd: cost.toFixed(6),
      co2g: co2.toFixed(4),
      latencyMs: dto.latencyMs ?? null,
      host: dto.host,
      classification: null,
      ts: new Date(dto.ts),
    });
    try {
      return await this.repo.save(event);
    } catch (error) {
      if (dto.eventRef) {
        const existing = await this.repo.findOne({ where: { eventRef: dto.eventRef } });
        if (existing) return existing;
      }
      throw error;
    }
  }

  /**
   * Ingests an event from the OSS relay, authenticated per key (`/v1/w/{ws}/{key}/events`).
   *
   * Key difference with `ingest`: attribution comes from the key resolved by the guard,
   * never from the payload. The relay runs on the customer's side, so its request body
   * cannot be trusted to say who owns the event — taking it from the key guarantees no
   * event can ever land in someone else's org.
   */
  async ingestFromKey(key: IngestionKey, dto: IngestKeyEventDto): Promise<UsageEvent> {
    const orgId = key.accountId;
    // Nominative key → userId = memberId. Machine key (memberId null) → the
    // `member:<accountId>` convention resolveOrgId knows how to read back: usage stays
    // attached to the org without naming a person.
    const userId = key.memberId ?? `member:${orgId}`;

    const toolStatus = this.catalog
      ? await this.catalog.classifyUsage(orgId, {
          provider: dto.provider ?? null,
          model: dto.model ?? null,
          host: dto.host,
          detectedStatus: dto.toolStatus,
        })
      : dto.toolStatus;

    const cost = this.pricing.computeCostUsd(dto.model ?? null, dto.tokensIn ?? null, dto.tokensOut ?? null);
    const co2 = this.pricing.computeCo2g(dto.model ?? null, dto.tokensIn ?? null, dto.tokensOut ?? null);

    const event = this.repo.create({
      // The relay contract carries no eventRef: unlike the proxy channel, no dedup is
      // possible here. A retry after a timeout creates a duplicate.
      eventRef: null,
      orgId,
      // The workspace comes from the key, not from the member: a machine key has no
      // member, and a nominative member may belong to no workspace at all.
      workspaceId: key.workspaceId,
      userId,
      apiKeyId: null,
      appSource: dto.appSource ?? null,
      provider: dto.provider ?? null,
      toolStatus,
      model: dto.model ?? null,
      tokensIn: dto.tokensIn ?? null,
      tokensOut: dto.tokensOut ?? null,
      costUsd: cost.toFixed(6),
      co2g: co2.toFixed(4),
      latencyMs: dto.latencyMs ?? null,
      host: dto.host,
      classification: null,
      // The relay timestamps in milliseconds since epoch, where the proxy sends ISO.
      ts: new Date(dto.ts),
    });

    // `cacheCreation` / `cacheRead` are accepted by the DTO (the relay sends them and
    // `forbidNonWhitelisted` would reject the request otherwise) but not stored:
    // UsageEvent has no such columns. Keeping them requires a migration.
    return this.repo.save(event);
  }

  /**
   * Interrogation paramétrée des metadata d'usage. Tous les filtres sont liés (pas de SQL
   * concaténé); le groupBy passe par une allowlist. Exposé au LLM comme outil `query_usage`.
   */
  async queryUsage(orgId: string | null, q: UsageQuery): Promise<{
    filters: UsageQuery;
    totals: { eventCount: number; totalCostUsd: number; totalCo2g: number; totalTokens: number };
    groups: { key: string | null; count: number; costUsd: number; co2g: number; tokens: number }[];
  }> {
    const applyFilters = (qb: ReturnType<Repository<UsageEvent>['createQueryBuilder']>) => {
      this.scope(qb, orgId);
      if (q.dateFrom) qb.andWhere('e.ts >= :dateFrom', { dateFrom: q.dateFrom });
      if (q.dateTo) qb.andWhere('e.ts <= :dateTo', { dateTo: q.dateTo });
      if (q.model) qb.andWhere('e.model = :model', { model: q.model });
      if (q.provider) qb.andWhere('e.provider = :provider', { provider: q.provider });
      if (q.userId) qb.andWhere('e.userId = :userId', { userId: q.userId });
      if (q.classification) qb.andWhere('e.classification = :classification', { classification: q.classification });
      if (q.toolStatus) qb.andWhere('e.toolStatus = :toolStatus', { toolStatus: q.toolStatus });
      return qb;
    };

    const totalsRow = await applyFilters(this.repo.createQueryBuilder('e'))
      .select('COUNT(*)', 'cnt')
      .addSelect('COALESCE(SUM(e.costUsd),0)', 'cost')
      .addSelect('COALESCE(SUM(e.co2g),0)', 'co2')
      .addSelect('COALESCE(SUM(e.tokensIn + e.tokensOut),0)', 'tokens')
      .getRawOne<{ cnt: string; cost: string; co2: string; tokens: string }>();

    const totals = {
      eventCount: Number(totalsRow?.cnt ?? 0),
      totalCostUsd: Number(totalsRow?.cost ?? 0),
      totalCo2g: Number(totalsRow?.co2 ?? 0),
      totalTokens: Number(totalsRow?.tokens ?? 0),
    };

    let groups: { key: string | null; count: number; costUsd: number; co2g: number; tokens: number }[] = [];
    const col = q.groupBy && q.groupBy !== 'none' ? GROUP_BY_COLUMNS[q.groupBy] : undefined;
    if (col) {
      const limit = Math.min(Math.max(Number(q.limit ?? 20) || 20, 1), 100);
      const rows = await applyFilters(this.repo.createQueryBuilder('e'))
        .select(col, 'key')
        .addSelect('COUNT(*)', 'count')
        .addSelect('COALESCE(SUM(e.costUsd),0)', 'cost')
        .addSelect('COALESCE(SUM(e.co2g),0)', 'co2')
        .addSelect('COALESCE(SUM(e.tokensIn + e.tokensOut),0)', 'tokens')
        .groupBy(col)
        .orderBy('count', 'DESC')
        .limit(limit)
        .getRawMany<{ key: string | null; count: string; cost: string; co2: string; tokens: string }>();
      groups = rows.map((r) => ({
        key: r.key,
        count: Number(r.count),
        costUsd: Number(r.cost),
        co2g: Number(r.co2),
        tokens: Number(r.tokens),
      }));
    }

    return { filters: q, totals, groups };
  }

  /** One snapshot of usage aggregates for the report. Prompt bodies are outside this query. */
  async evaluateUsage(orgId: string | null, days: number, workspaceId: string | null) {
    const rows = await this.repo.query<EvaluationAggregate[]>(
      `WITH observations AS (
         SELECT e.model, w.id AS workspace_id, w.name AS workspace, e."appSource" AS workload,
                e.host AS domain, e."costUsd" AS cost,
                e."toolStatus" IN ('shadow', 'unapproved') AS policy_exception,
                e."riskLevel" IN ('medium', 'high') AS sensitive
         FROM usage_events e
         LEFT JOIN members m ON e."workspaceId" IS NULL AND m.id::text = e."userId" AND m."accountId" = e."orgId"
         LEFT JOIN workspaces w ON w.id = COALESCE(e."workspaceId", m."workspaceId") AND w."accountId" = e."orgId"
         WHERE e."orgId" = $1 AND e.ts >= NOW() - ($2::integer * INTERVAL '1 day')
           AND ($3::uuid IS NULL OR w.id = $3)
       )
       SELECT CASE
                WHEN GROUPING(model) = 0 THEN 'model'
                WHEN GROUPING(workspace_id) = 0 THEN 'workspace'
                WHEN GROUPING(workload) = 0 THEN 'workload'
                WHEN GROUPING(domain) = 0 THEN 'domain'
                ELSE 'total'
              END AS "group",
              COALESCE(model, workspace, workload, domain) AS name,
              COUNT(*) AS requests,
              COUNT(*) FILTER (WHERE policy_exception) AS exceptions,
              COUNT(*) FILTER (WHERE sensitive) AS sensitive,
              COALESCE(SUM(cost), 0) AS "costUsd"
       FROM observations
       GROUP BY GROUPING SETS ((), (model), (workspace_id, workspace), (workload), (domain))
       ORDER BY COUNT(*) DESC, name`,
      [orgId, days, workspaceId],
    );

    const metrics = (row?: EvaluationAggregate) => ({
      requests: Number(row?.requests ?? 0),
      exceptions: Number(row?.exceptions ?? 0),
      sensitive: Number(row?.sensitive ?? 0),
      costUsd: Number(row?.costUsd ?? 0),
    });
    const group = (kind: EvaluationGroup) => rows
      .filter((row) => row.group === kind)
      .map((row) => ({ name: row.name, ...metrics(row) }));

    return {
      days,
      totals: metrics(rows.find((row) => row.group === 'total')),
      models: group('model').filter((row) => row.name !== null),
      workspaces: group('workspace'),
      workloads: group('workload'),
      domains: group('domain'),
    };
  }

  /** Récapitulatif global pour le dashboard (coût, tokens, mix modèles, shadow). */
  async summary(orgId: string | null, userIds?: string[] | null): Promise<{
    totalCostUsd: number;
    totalCo2g: number;
    totalTokens: number;
    eventCount: number;
    activeUsers: number;
    byModel: { model: string; provider: string; count: number; costUsd: number }[];
    shadowToolCount: number;
    topUsers: { userId: string; costUsd: number }[];
  }> {
    // Filtre équipe (dashboard par team) : restreint aux events des membres fournis.
    // `userIds = []` (équipe sans aucun émetteur) -> impossible WHERE pour ne rien renvoyer.
    const team = userIds != null;
    const teamWhere = (qb: ReturnType<Repository<UsageEvent>['createQueryBuilder']>) => {
      this.scope(qb, orgId);
      if (!team) return qb;
      if (userIds!.length === 0) return qb.andWhere('1 = 0');
      return qb.andWhere('e.userId IN (:...userIds)', { userIds });
    };

    const totals = await teamWhere(
      this.repo
        .createQueryBuilder('e')
        .select('COALESCE(SUM(e.costUsd),0)', 'cost')
        .addSelect('COALESCE(SUM(e.co2g),0)', 'co2')
        .addSelect('COALESCE(SUM(e.tokensIn + e.tokensOut),0)', 'tokens')
        .addSelect('COUNT(*)', 'cnt')
        .addSelect('COUNT(DISTINCT e.userId)', 'users'),
    ).getRawOne<{ cost: string; co2: string; tokens: string; cnt: string; users: string }>();

    const byModel = await teamWhere(
      this.repo
        .createQueryBuilder('e')
        .select('e.model', 'model')
        .addSelect('COUNT(*)', 'count')
        .addSelect('COALESCE(SUM(e.costUsd),0)', 'cost')
        .where('e.model IS NOT NULL'),
    )
      .groupBy('e.model')
      .orderBy('count', 'DESC')
      .getRawMany<{ model: string; count: string; cost: string }>();

    const shadow = await teamWhere(
      this.repo
        .createQueryBuilder('e')
        .select('COUNT(DISTINCT e.host)', 'cnt')
        .where("e.toolStatus = 'shadow'"),
    ).getRawOne<{ cnt: string }>();

    const topUsers = await teamWhere(
      this.repo
        .createQueryBuilder('e')
        .select('e.userId', 'userId')
        .addSelect('COALESCE(SUM(e.costUsd),0)', 'cost')
        .where('e.userId IS NOT NULL'),
    )
      .groupBy('e.userId')
      .orderBy('cost', 'DESC')
      .limit(10)
      .getRawMany<{ userId: string; cost: string }>();

    return {
      totalCostUsd: Number(totals?.cost ?? 0),
      totalCo2g: Number(totals?.co2 ?? 0),
      totalTokens: Number(totals?.tokens ?? 0),
      eventCount: Number(totals?.cnt ?? 0),
      activeUsers: Number(totals?.users ?? 0),
      byModel: byModel.map((m) => ({ model: m.model, provider: providerForModel(m.model), count: Number(m.count), costUsd: Number(m.cost) })),
      shadowToolCount: Number(shadow?.cnt ?? 0),
      topUsers: topUsers.map((u) => ({ userId: u.userId, costUsd: Number(u.cost) })),
    };
  }

  /** Tendance d'usage par jour sur les `days` derniers jours (pour le graphe dashboard). */
  async timeseries(
    orgId: string | null,
    days = 30,
    userIds?: string[] | null,
  ): Promise<{ date: string; eventCount: number; costUsd: number; tokens: number }[]> {
    const qb = this.repo
      .createQueryBuilder('e')
      .select("to_char(date_trunc('day', e.ts), 'YYYY-MM-DD')", 'date')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(e.costUsd),0)', 'cost')
      .addSelect('COALESCE(SUM(e.tokensIn + e.tokensOut),0)', 'tokens')
      .where("e.ts >= NOW() - (:days * INTERVAL '1 day')", { days });
    this.scope(qb, orgId, userIds);
    const rows = await qb
      .groupBy("date_trunc('day', e.ts)")
      .orderBy("date_trunc('day', e.ts)", 'ASC')
      .getRawMany<{ date: string; count: string; cost: string; tokens: string }>();

    return rows.map((r) => ({
      date: r.date,
      eventCount: Number(r.count),
      costUsd: Number(r.cost),
      tokens: Number(r.tokens),
    }));
  }

  /** Agrégats d'usage PAR utilisateur (table classement du dashboard Users). */
  async usersBreakdown(orgId: string | null): Promise<
    {
      userId: string;
      eventCount: number;
      costUsd: number;
      co2g: number;
      tokens: number;
      modelCount: number;
      shadowCount: number;
    }[]
  > {
    const qb = this.repo
      .createQueryBuilder('e')
      .select('e.userId', 'userId')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(e.costUsd),0)', 'cost')
      .addSelect('COALESCE(SUM(e.co2g),0)', 'co2')
      .addSelect('COALESCE(SUM(e.tokensIn + e.tokensOut),0)', 'tokens')
      .addSelect('COUNT(DISTINCT e.model)', 'models')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'shadow')", 'shadow')
      .where('e.userId IS NOT NULL');
    this.scope(qb, orgId);
    const rows = await qb
      .groupBy('e.userId')
      .orderBy('cost', 'DESC')
      .getRawMany<{
        userId: string;
        count: string;
        cost: string;
        co2: string;
        tokens: string;
        models: string;
        shadow: string;
      }>();

    return rows.map((r) => ({
      userId: r.userId,
      eventCount: Number(r.count),
      costUsd: Number(r.cost),
      co2g: Number(r.co2),
      tokens: Number(r.tokens),
      modelCount: Number(r.models),
      shadowCount: Number(r.shadow),
    }));
  }

  /** Détail des modèles utilisés par un utilisateur (drill-down dashboard Users). */
  async userModels(
    orgId: string | null,
    userId: string,
  ): Promise<{ model: string; provider: string | null; count: number; costUsd: number; tokens: number }[]> {
    const qb = this.repo
      .createQueryBuilder('e')
      .select('e.model', 'model')
      .addSelect('MAX(e.provider)', 'provider')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(e.costUsd),0)', 'cost')
      .addSelect('COALESCE(SUM(e.tokensIn + e.tokensOut),0)', 'tokens')
      .where('e.userId = :userId', { userId })
      .andWhere('e.model IS NOT NULL');
    this.scope(qb, orgId);
    const rows = await qb
      .groupBy('e.model')
      .orderBy('cost', 'DESC')
      .getRawMany<{ model: string; provider: string | null; count: string; cost: string; tokens: string }>();

    return rows.map((r) => ({
      model: r.model,
      provider: r.provider,
      count: Number(r.count),
      costUsd: Number(r.cost),
      tokens: Number(r.tokens),
    }));
  }

  /** Destinations shadow utilisées par UN utilisateur (drill-down Risk). */
  async userShadowHosts(
    orgId: string | null,
    userId: string,
  ): Promise<{ host: string; provider: string | null; count: number; tokensIn: number; costUsd: number }[]> {
    const qb = this.repo
      .createQueryBuilder('e')
      .select('e.host', 'host')
      .addSelect('MAX(e.provider)', 'provider')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(e.tokensIn),0)', 'tokensIn')
      .addSelect('COALESCE(SUM(e.costUsd),0)', 'cost')
      .where('e.userId = :userId', { userId })
      .andWhere("e.toolStatus = 'shadow'");
    this.scope(qb, orgId);
    const rows = await qb
      .groupBy('e.host')
      .orderBy('"tokensIn"', 'DESC')
      .getRawMany<{ host: string; provider: string | null; count: string; tokensIn: string; cost: string }>();

    return rows.map((r) => ({
      host: r.host,
      provider: r.provider,
      count: Number(r.count),
      tokensIn: Number(r.tokensIn),
      costUsd: Number(r.cost),
    }));
  }

  /** Répartition par statut d'outil (approved / shadow / unknown) — donut Users. */
  async toolStatusBreakdown(orgId: string | null): Promise<{ status: string; count: number }[]> {
    const qb = this.repo
      .createQueryBuilder('e')
      .select('e.toolStatus', 'status')
      .addSelect('COUNT(*)', 'count');
    this.scope(qb, orgId);
    const rows = await qb
      .groupBy('e.toolStatus')
      .orderBy('count', 'DESC')
      .getRawMany<{ status: string; count: string }>();

    return rows.map((r) => ({ status: r.status, count: Number(r.count) }));
  }

  /** Agrégats d'usage PAR modèle (table + charts du dashboard Models). */
  async modelsBreakdown(orgId: string | null): Promise<
    {
      model: string;
      provider: string | null;
      requests: number;
      userCount: number;
      costUsd: number;
      co2g: number;
      tokensIn: number;
      tokensOut: number;
      tokens: number;
      avgLatencyMs: number;
      shadowCount: number;
    }[]
  > {
    const qb = this.repo
      .createQueryBuilder('e')
      .select('e.model', 'model')
      .addSelect('MAX(e.provider)', 'provider')
      .addSelect('COUNT(*)', 'requests')
      .addSelect('COUNT(DISTINCT e.userId)', 'users')
      .addSelect('COALESCE(SUM(e.costUsd),0)', 'cost')
      .addSelect('COALESCE(SUM(e.co2g),0)', 'co2')
      .addSelect('COALESCE(SUM(e.tokensIn),0)', 'tin')
      .addSelect('COALESCE(SUM(e.tokensOut),0)', 'tout')
      .addSelect('COALESCE(AVG(e.latencyMs),0)', 'latency')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'shadow')", 'shadow')
      .where('e.model IS NOT NULL');
    this.scope(qb, orgId);
    const rows = await qb
      .groupBy('e.model')
      .orderBy('cost', 'DESC')
      .getRawMany<{
        model: string;
        provider: string | null;
        requests: string;
        users: string;
        cost: string;
        co2: string;
        tin: string;
        tout: string;
        latency: string;
        shadow: string;
      }>();

    return rows.map((r) => {
      const tokensIn = Number(r.tin);
      const tokensOut = Number(r.tout);
      return {
        model: r.model,
        provider: r.provider,
        requests: Number(r.requests),
        userCount: Number(r.users),
        costUsd: Number(r.cost),
        co2g: Number(r.co2),
        tokensIn,
        tokensOut,
        tokens: tokensIn + tokensOut,
        avgLatencyMs: Math.round(Number(r.latency)),
        shadowCount: Number(r.shadow),
      };
    });
  }

  /** Tendance d'usage par modèle et par jour (multi-lignes du dashboard Models). */
  async modelsTimeseries(
    orgId: string | null,
    days = 30,
  ): Promise<{ date: string; model: string; eventCount: number }[]> {
    const qb = this.repo
      .createQueryBuilder('e')
      .select("to_char(date_trunc('day', e.ts), 'YYYY-MM-DD')", 'date')
      .addSelect('e.model', 'model')
      .addSelect('COUNT(*)', 'count')
      .where('e.model IS NOT NULL')
      .andWhere("e.ts >= NOW() - (:days * INTERVAL '1 day')", { days });
    this.scope(qb, orgId);
    const rows = await qb
      .groupBy("date_trunc('day', e.ts)")
      .addGroupBy('e.model')
      .orderBy("date_trunc('day', e.ts)", 'ASC')
      .getRawMany<{ date: string; model: string; count: string }>();

    return rows.map((r) => ({ date: r.date, model: r.model, eventCount: Number(r.count) }));
  }

  /** Récapitulatif RISQUE — shadow AI, classification (RGPD). Dashboard Risk. */
  async riskSummary(orgId: string | null): Promise<{
    totalEvents: number;
    approvedEvents: number;
    unapprovedEvents: number;
    shadowEvents: number;
    unknownEvents: number;
    policyViolationEvents: number;
    policyViolationShare: number;
    policyViolationUsers: number;
    policyViolationDestinations: number;
    policyViolationTokensIn: number;
    policyViolationCostUsd: number;
    shadowShare: number;
    shadowCostUsd: number;
    shadowUsers: number;
    shadowHosts: number;
    shadowTokensIn: number;
    personalUseEvents: number;
    personalUseShare: number;
    classification: { classification: string; count: number }[];
  }> {
    const tQb = this.repo
      .createQueryBuilder('e')
      .select('COUNT(*)', 'total')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'approved')", 'approved')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'unapproved')", 'unapproved')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'shadow')", 'shadow')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'unknown')", 'unknown')
      .addSelect("COUNT(DISTINCT e.userId) FILTER (WHERE e.toolStatus IN ('unapproved','shadow'))", 'policyUsers')
      .addSelect("COUNT(DISTINCT e.host) FILTER (WHERE e.toolStatus IN ('unapproved','shadow'))", 'policyDestinations')
      .addSelect("COALESCE(SUM(e.tokensIn) FILTER (WHERE e.toolStatus IN ('unapproved','shadow')),0)", 'policyTokensIn')
      .addSelect("COALESCE(SUM(e.costUsd) FILTER (WHERE e.toolStatus IN ('unapproved','shadow')),0)", 'policyCost')
      .addSelect("COALESCE(SUM(e.costUsd) FILTER (WHERE e.toolStatus = 'shadow'),0)", 'shadowCost')
      .addSelect("COALESCE(SUM(e.tokensIn) FILTER (WHERE e.toolStatus = 'shadow'),0)", 'shadowTokensIn')
      .addSelect("COUNT(*) FILTER (WHERE e.classification = 'perso')", 'persoEvents')
      .addSelect("COUNT(DISTINCT e.userId) FILTER (WHERE e.toolStatus = 'shadow')", 'shadowUsers')
      .addSelect("COUNT(DISTINCT e.host) FILTER (WHERE e.toolStatus = 'shadow')", 'shadowHosts');
    this.scope(tQb, orgId);
    const t = await tQb.getRawOne<{
      total: string;
      approved: string;
      unapproved: string;
      shadow: string;
      unknown: string;
      policyUsers: string;
      policyDestinations: string;
      policyTokensIn: string;
      policyCost: string;
      shadowCost: string;
      shadowTokensIn: string;
      persoEvents: string;
      shadowUsers: string;
      shadowHosts: string;
    }>();

    const clsQb = this.repo
      .createQueryBuilder('e')
      .select("COALESCE(e.classification, 'unclassified')", 'classification')
      .addSelect('COUNT(*)', 'count');
    this.scope(clsQb, orgId);
    const cls = await clsQb
      .groupBy('e.classification')
      .orderBy('count', 'DESC')
      .getRawMany<{ classification: string; count: string }>();

    const total = Number(t?.total ?? 0);
    const unapproved = Number(t?.unapproved ?? 0);
    const shadow = Number(t?.shadow ?? 0);
    const policyViolations = unapproved + shadow;
    const perso = Number(t?.persoEvents ?? 0);
    return {
      totalEvents: total,
      approvedEvents: Number(t?.approved ?? 0),
      unapprovedEvents: unapproved,
      shadowEvents: shadow,
      unknownEvents: Number(t?.unknown ?? 0),
      policyViolationEvents: policyViolations,
      policyViolationShare: total > 0 ? policyViolations / total : 0,
      policyViolationUsers: Number(t?.policyUsers ?? 0),
      policyViolationDestinations: Number(t?.policyDestinations ?? 0),
      policyViolationTokensIn: Number(t?.policyTokensIn ?? 0),
      policyViolationCostUsd: Number(t?.policyCost ?? 0),
      shadowShare: total > 0 ? shadow / total : 0,
      shadowCostUsd: Number(t?.shadowCost ?? 0),
      shadowUsers: Number(t?.shadowUsers ?? 0),
      shadowHosts: Number(t?.shadowHosts ?? 0),
      shadowTokensIn: Number(t?.shadowTokensIn ?? 0),
      personalUseEvents: perso,
      personalUseShare: total > 0 ? perso / total : 0,
      classification: cls.map((c) => ({ classification: c.classification, count: Number(c.count) })),
    };
  }

  /** Destinations shadow (hôtes non approuvés) — dashboard Risk. */
  async shadowHosts(orgId: string | null): Promise<
    { host: string; provider: string | null; count: number; costUsd: number; tokensIn: number; userCount: number }[]
  > {
    const qb = this.repo
      .createQueryBuilder('e')
      .select('e.host', 'host')
      .addSelect('MAX(e.provider)', 'provider')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(e.costUsd),0)', 'cost')
      .addSelect('COALESCE(SUM(e.tokensIn),0)', 'tokensIn')
      .addSelect('COUNT(DISTINCT e.userId)', 'users')
      .where("e.toolStatus = 'shadow'");
    this.scope(qb, orgId);
    const rows = await qb
      .groupBy('e.host')
      .orderBy('"tokensIn"', 'DESC')
      .getRawMany<{ host: string; provider: string | null; count: string; cost: string; tokensIn: string; users: string }>();

    return rows.map((r) => ({
      host: r.host,
      provider: r.provider,
      count: Number(r.count),
      costUsd: Number(r.cost),
      tokensIn: Number(r.tokensIn),
      userCount: Number(r.users),
    }));
  }

  /** Utilisateurs avec usage shadow (offenders) — dashboard Risk. */
  async shadowUsers(orgId: string | null): Promise<
    {
      userId: string;
      shadowCount: number;
      costUsd: number;
      hostCount: number;
      shadowTokensIn: number;
      personalUseEvents: number;
      totalEvents: number;
    }[]
  > {
    const qb = this.repo
      .createQueryBuilder('e')
      .select('e.userId', 'userId')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'shadow')", 'count')
      .addSelect("COALESCE(SUM(e.costUsd) FILTER (WHERE e.toolStatus = 'shadow'),0)", 'cost')
      .addSelect("COUNT(DISTINCT e.host) FILTER (WHERE e.toolStatus = 'shadow')", 'hosts')
      .addSelect("COALESCE(SUM(e.tokensIn) FILTER (WHERE e.toolStatus = 'shadow'),0)", 'tokensIn')
      .addSelect("COUNT(*) FILTER (WHERE e.classification = 'perso')", 'perso')
      .addSelect('COUNT(*)', 'total')
      .where('e.userId IS NOT NULL');
    this.scope(qb, orgId);
    const rows = await qb
      .groupBy('e.userId')
      .having("COUNT(*) FILTER (WHERE e.toolStatus = 'shadow') > 0 OR COUNT(*) FILTER (WHERE e.classification = 'perso') > 0")
      .orderBy('"tokensIn"', 'DESC')
      .getRawMany<{
        userId: string;
        count: string;
        cost: string;
        hosts: string;
        tokensIn: string;
        perso: string;
        total: string;
      }>();

    return rows.map((r) => ({
      userId: r.userId,
      shadowCount: Number(r.count),
      costUsd: Number(r.cost),
      hostCount: Number(r.hosts),
      shadowTokensIn: Number(r.tokensIn),
      personalUseEvents: Number(r.perso),
      totalEvents: Number(r.total),
    }));
  }

  /** Accès approuvé, non approuvé et hors canal PAR fournisseur — dashboard Risk. */
  async riskByProvider(orgId: string | null): Promise<
    { provider: string; approved: number; unapproved: number; shadow: number; unknown: number; total: number }[]
  > {
    const qb = this.repo
      .createQueryBuilder('e')
      .select('e.provider', 'provider')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'approved')", 'approved')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'unapproved')", 'unapproved')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'shadow')", 'shadow')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'unknown')", 'unknown')
      .addSelect('COUNT(*)', 'total')
      .where('e.provider IS NOT NULL');
    this.scope(qb, orgId);
    const rows = await qb
      .groupBy('e.provider')
      .orderBy('shadow', 'DESC')
      .getRawMany<{ provider: string; approved: string; unapproved: string; shadow: string; unknown: string; total: string }>();

    return rows.map((r) => ({
      provider: r.provider,
      approved: Number(r.approved),
      unapproved: Number(r.unapproved),
      shadow: Number(r.shadow),
      unknown: Number(r.unknown),
      total: Number(r.total),
    }));
  }

  /** Accès approuvé, non approuvé et hors canal PAR modèle — dashboard Risk. */
  async riskByModel(orgId: string | null): Promise<
    { model: string; provider: string | null; approved: number; unapproved: number; shadow: number; unknown: number; total: number }[]
  > {
    const qb = this.repo
      .createQueryBuilder('e')
      .select('e.model', 'model')
      .addSelect('e.provider', 'provider')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'approved')", 'approved')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'unapproved')", 'unapproved')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'shadow')", 'shadow')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'unknown')", 'unknown')
      .addSelect('COUNT(*)', 'total')
      .where('e.model IS NOT NULL');
    this.scope(qb, orgId);
    const rows = await qb
      .groupBy('e.model')
      .addGroupBy('e.provider')
      .orderBy('total', 'DESC')
      .getRawMany<{
        model: string;
        provider: string | null;
        approved: string;
        unapproved: string;
        shadow: string;
        unknown: string;
        total: string;
      }>();

    return rows.map((r) => ({
      model: r.model,
      provider: r.provider,
      approved: Number(r.approved),
      unapproved: Number(r.unapproved),
      shadow: Number(r.shadow),
      unknown: Number(r.unknown),
      total: Number(r.total),
    }));
  }

  /**
   * Classement des utilisateurs par usage PERSONNEL / SENSIBLE (dashboard Prompts).
   * Personnel = classification perso/ambigu; sensible = riskLevel high/medium (LLM-judge).
   */
  async promptUsers(orgId: string | null): Promise<
    {
      userId: string;
      totalEvents: number;
      personalEvents: number;
      ambiguousEvents: number;
      professionalEvents: number;
      sensitiveEvents: number;
      capturedEvents: number;
      avgSensitivity: number;
    }[]
  > {
    const qb = this.repo
      .createQueryBuilder('e')
      .select('e.userId', 'userId')
      .addSelect('COUNT(*)', 'total')
      .addSelect("COUNT(*) FILTER (WHERE e.classification = 'perso')", 'perso')
      .addSelect("COUNT(*) FILTER (WHERE e.classification = 'ambigu')", 'ambigu')
      .addSelect("COUNT(*) FILTER (WHERE e.classification = 'pro')", 'pro')
      .addSelect("COUNT(*) FILTER (WHERE e.riskLevel IN ('high','medium'))", 'sensitive')
      .addSelect('COUNT(*) FILTER (WHERE e.riskCategories IS NOT NULL)', 'captured')
      .addSelect('COALESCE(AVG(e.sensitivityScore),0)', 'avgSens')
      .where('e.userId IS NOT NULL');
    this.scope(qb, orgId);
    const rows = await qb
      .groupBy('e.userId')
      .having(
        "COUNT(*) FILTER (WHERE e.classification IN ('perso','ambigu')) > 0 OR COUNT(*) FILTER (WHERE e.riskLevel IN ('high','medium')) > 0",
      )
      .orderBy('perso', 'DESC')
      .addOrderBy('sensitive', 'DESC')
      .getRawMany<{
        userId: string;
        total: string;
        perso: string;
        ambigu: string;
        pro: string;
        sensitive: string;
        captured: string;
        avgSens: string;
      }>();

    return rows.map((r) => ({
      userId: r.userId,
      totalEvents: Number(r.total),
      personalEvents: Number(r.perso),
      ambiguousEvents: Number(r.ambigu),
      professionalEvents: Number(r.pro),
      sensitiveEvents: Number(r.sensitive),
      capturedEvents: Number(r.captured),
      avgSensitivity: Math.round(Number(r.avgSens)),
    }));
  }

  /**
   * Fréquence des catégories de données sensibles détectées (LLM-judge → riskCategories jsonb).
   * Dépile le tableau jsonb et compte chaque catégorie (pii, financial, credentials, …).
   */
  async sensitiveCategories(orgId: string | null): Promise<{ category: string; count: number }[]> {
    if (!orgId) return [];
    const rows = await this.repo.query(
      `SELECT cat AS category, COUNT(*)::int AS count
         FROM usage_events e, jsonb_array_elements_text(e."riskCategories") AS cat
        WHERE e."riskCategories" IS NOT NULL AND e."orgId" = $1
        GROUP BY cat
        ORDER BY count DESC`,
      [orgId],
    );
    return (rows as { category: string; count: number }[]).map((r) => ({
      category: r.category,
      count: Number(r.count),
    }));
  }

  /** Tendance du risque par jour (approved / unapproved / shadow / unknown) — dashboard Risk. */
  async riskTimeseries(
    orgId: string | null,
    days = 30,
  ): Promise<{ date: string; approved: number; unapproved: number; shadow: number; unknown: number }[]> {
    const qb = this.repo
      .createQueryBuilder('e')
      .select("to_char(date_trunc('day', e.ts), 'YYYY-MM-DD')", 'date')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'approved')", 'approved')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'unapproved')", 'unapproved')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'shadow')", 'shadow')
      .addSelect("COUNT(*) FILTER (WHERE e.toolStatus = 'unknown')", 'unknown')
      .where("e.ts >= NOW() - (:days * INTERVAL '1 day')", { days });
    this.scope(qb, orgId);
    const rows = await qb
      .groupBy("date_trunc('day', e.ts)")
      .orderBy("date_trunc('day', e.ts)", 'ASC')
      .getRawMany<{ date: string; approved: string; unapproved: string; shadow: string; unknown: string }>();

    return rows.map((r) => ({
      date: r.date,
      approved: Number(r.approved),
      unapproved: Number(r.unapproved),
      shadow: Number(r.shadow),
      unknown: Number(r.unknown),
    }));
  }
}
