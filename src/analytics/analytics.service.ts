import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UsageEvent } from '../entities/usage-event.entity';
import { IngestEventDto } from './dto/ingest-event.dto';
import { computeCostUsd, computeCo2g } from '../common/pricing.util';
import { KeysService } from '../ai/keys.service';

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

  /** Récapitulatif global pour le dashboard (coût, tokens, mix modèles, shadow). */
  async summary(): Promise<{
    totalCostUsd: number;
    totalCo2g: number;
    totalTokens: number;
    eventCount: number;
    activeUsers: number;
    byModel: { model: string; count: number; costUsd: number }[];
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
      byModel: byModel.map((m) => ({ model: m.model, count: Number(m.count), costUsd: Number(m.cost) })),
      shadowToolCount: Number(shadow?.cnt ?? 0),
      topUsers: topUsers.map((u) => ({ userId: u.userId, costUsd: Number(u.cost) })),
    };
  }
}
