import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UsageEvent } from '../entities/usage-event.entity';
import { IngestEventDto } from './dto/ingest-event.dto';
import { computeCostUsd, computeCo2g, providerForModel } from '../common/pricing.util';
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

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectRepository(UsageEvent)
    private readonly repo: Repository<UsageEvent>,
    private readonly keys: KeysService,
  ) {}

  /** Ingère un event metadata du proxy. Calcule coût + CO2 ici (pas dans le proxy). */
  async ingest(dto: IngestEventDto): Promise<UsageEvent> {
    const cost = computeCostUsd(dto.model ?? null, dto.tokensIn ?? null, dto.tokensOut ?? null);
    const co2 = computeCo2g(dto.model ?? null, dto.tokensIn ?? null, dto.tokensOut ?? null);

    // Binding employé via la clé API. Le hash prime sur un userId fourni à la main.
    const owner = dto.apiKeyHash ? await this.keys.resolveByHash(dto.apiKeyHash) : null;

    const event = this.repo.create({
      orgId: owner?.orgId ?? null,
      userId: owner?.employeeId ?? dto.userId ?? null,
      apiKeyId: owner?.apiKeyId ?? null,
      appSource: dto.appSource ?? null,
      provider: dto.provider ?? null,
      toolStatus: dto.toolStatus,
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
    return this.repo.save(event);
  }

  /**
   * Interrogation paramétrée des metadata d'usage. Tous les filtres sont liés (pas de SQL
   * concaténé); le groupBy passe par une allowlist. Exposé au LLM comme outil `query_usage`.
   */
  async queryUsage(q: UsageQuery): Promise<{
    filters: UsageQuery;
    totals: { eventCount: number; totalCostUsd: number; totalCo2g: number; totalTokens: number };
    groups: { key: string | null; count: number; costUsd: number; co2g: number; tokens: number }[];
  }> {
    const applyFilters = (qb: ReturnType<Repository<UsageEvent>['createQueryBuilder']>) => {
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

  /** Récapitulatif global pour le dashboard (coût, tokens, mix modèles, shadow). */
  async summary(): Promise<{
    totalCostUsd: number;
    totalCo2g: number;
    totalTokens: number;
    eventCount: number;
    activeUsers: number;
    byModel: { model: string; provider: string; count: number; costUsd: number }[];
    shadowToolCount: number;
    topUsers: { userId: string; costUsd: number }[];
  }> {
    const totals = await this.repo
      .createQueryBuilder('e')
      .select('COALESCE(SUM(e.costUsd),0)', 'cost')
      .addSelect('COALESCE(SUM(e.co2g),0)', 'co2')
      .addSelect('COALESCE(SUM(e.tokensIn + e.tokensOut),0)', 'tokens')
      .addSelect('COUNT(*)', 'cnt')
      .addSelect('COUNT(DISTINCT e.userId)', 'users')
      .getRawOne<{ cost: string; co2: string; tokens: string; cnt: string; users: string }>();

    const byModel = await this.repo
      .createQueryBuilder('e')
      .select('e.model', 'model')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(e.costUsd),0)', 'cost')
      .where('e.model IS NOT NULL')
      .groupBy('e.model')
      .orderBy('count', 'DESC')
      .getRawMany<{ model: string; count: string; cost: string }>();

    const shadow = await this.repo
      .createQueryBuilder('e')
      .select('COUNT(DISTINCT e.host)', 'cnt')
      .where("e.toolStatus = 'shadow'")
      .getRawOne<{ cnt: string }>();

    const topUsers = await this.repo
      .createQueryBuilder('e')
      .select('e.userId', 'userId')
      .addSelect('COALESCE(SUM(e.costUsd),0)', 'cost')
      .where('e.userId IS NOT NULL')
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
    days = 30,
  ): Promise<{ date: string; eventCount: number; costUsd: number; tokens: number }[]> {
    const rows = await this.repo
      .createQueryBuilder('e')
      .select("to_char(date_trunc('day', e.ts), 'YYYY-MM-DD')", 'date')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(e.costUsd),0)', 'cost')
      .addSelect('COALESCE(SUM(e.tokensIn + e.tokensOut),0)', 'tokens')
      .where("e.ts >= NOW() - (:days * INTERVAL '1 day')", { days })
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
}
