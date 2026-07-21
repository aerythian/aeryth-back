import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'crypto';
import { EntityManager, LessThanOrEqual, Repository } from 'typeorm';
import { decrypt, encrypt } from '../common/crypto.util';
import { TelemetryConnector } from '../entities/telemetry-connector.entity';
import { TelemetryDelivery } from '../entities/telemetry-delivery.entity';
import { UsageEvent } from '../entities/usage-event.entity';
import { CreateTelemetryConnectorDto, UpdateTelemetryConnectorDto } from './dto';
import { OtlpHttpDriver } from './otlp-http.driver';
import { ConnectorHealth, UsageRecordedV1 } from './telemetry.types';

const MAX_ATTEMPTS = 8;
const WORKER_INTERVAL_MS = 1_000;
const WORKER_BATCH_SIZE = 100;

export interface ConnectorView {
  id: string;
  name: string;
  type: string;
  endpoint: string;
  signals: string[];
  enabled: boolean;
  lastSuccessAt: Date | null;
  lastFailureAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class TelemetryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelemetryService.name);
  private timer: NodeJS.Timeout | null = null;
  private working = false;

  constructor(
    @InjectRepository(TelemetryConnector) private readonly connectors: Repository<TelemetryConnector>,
    @InjectRepository(TelemetryDelivery) private readonly deliveries: Repository<TelemetryDelivery>,
    private readonly driver: OtlpHttpDriver,
  ) {}

  onModuleInit(): void {
    if (process.env.TELEMETRY_WORKER_ENABLED === 'false') return;
    this.timer = setInterval(() => void this.runOnce().catch((error: Error) => this.logger.error(`telemetry worker failed: ${error.message}`)), WORKER_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async list(orgId: string | null): Promise<ConnectorView[]> {
    if (!orgId) return [];
    const rows = await this.connectors.find({ where: { orgId }, order: { createdAt: 'DESC' } });
    return rows.map((row) => this.toView(row));
  }

  async get(orgId: string | null, id: string): Promise<ConnectorView> {
    return this.toView(await this.require(orgId, id));
  }

  async create(orgId: string | null, dto: CreateTelemetryConnectorDto): Promise<ConnectorView> {
    if (!orgId) throw new BadRequestException('organization is required');
    await this.driver.validateEndpoint(dto.endpoint);
    const row = this.connectors.create({
      orgId,
      name: dto.name.trim(),
      type: dto.type ?? 'otlp_http',
      endpoint: dto.endpoint,
      encryptedHeaders: dto.headers ? encrypt(JSON.stringify(this.cleanHeaders(dto.headers))) : null,
      signals: dto.signals ?? ['logs', 'metrics'],
      enabled: dto.enabled ?? true,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastError: null,
    });
    return this.toView(await this.connectors.save(row));
  }

  async update(orgId: string | null, id: string, dto: UpdateTelemetryConnectorDto): Promise<ConnectorView> {
    const row = await this.require(orgId, id);
    if (dto.endpoint != null) await this.driver.validateEndpoint(dto.endpoint);
    if (dto.name != null) row.name = dto.name.trim();
    if (dto.endpoint != null) row.endpoint = dto.endpoint;
    if (dto.headers != null) row.encryptedHeaders = encrypt(JSON.stringify(this.cleanHeaders(dto.headers)));
    if (dto.signals != null) row.signals = dto.signals;
    if (dto.enabled != null) row.enabled = dto.enabled;
    return this.toView(await this.connectors.save(row));
  }

  async remove(orgId: string | null, id: string): Promise<{ ok: true }> {
    const row = await this.require(orgId, id);
    await this.connectors.remove(row);
    return { ok: true };
  }

  async test(orgId: string | null, id: string): Promise<ConnectorHealth> {
    const row = await this.require(orgId, id);
    try {
      await this.driver.test(row, this.headers(row));
      row.lastSuccessAt = new Date();
      row.lastError = null;
      await this.connectors.save(row);
      return { ok: true, message: 'OTLP test event delivered' };
    } catch (error) {
      const message = this.errorMessage(error);
      row.lastFailureAt = new Date();
      row.lastError = message;
      await this.connectors.save(row);
      return { ok: false, message };
    }
  }

  async health(orgId: string | null, id: string): Promise<ConnectorView & { pendingDeliveries: number }> {
    const row = await this.require(orgId, id);
    const pendingDeliveries = await this.deliveries.count({ where: { connectorId: row.id, status: 'pending' } });
    return { ...this.toView(row), pendingDeliveries };
  }

  /** Called from the analytics transaction after the usage event has been persisted. */
  async enqueueUsageRecorded(manager: EntityManager, event: UsageEvent): Promise<void> {
    if (!event.orgId) return;
    const connectorRepo = manager.getRepository(TelemetryConnector);
    const deliveryRepo = manager.getRepository(TelemetryDelivery);
    const targets = await connectorRepo.find({ where: { orgId: event.orgId, enabled: true } });
    if (!targets.length) return;
    const payload = this.toUsageRecorded(event);
    await deliveryRepo.save(targets.map((connector) => deliveryRepo.create({
      connectorId: connector.id,
      orgId: event.orgId!,
      sourceEventId: event.id,
      eventType: payload.type,
      schemaVersion: payload.version,
      payload: payload as unknown as Record<string, unknown>,
      status: 'pending',
      attempts: 0,
      nextAttemptAt: new Date(),
      lockedAt: null,
      lockToken: null,
      deliveredAt: null,
      lastError: null,
    })));
  }

  /** One worker iteration. Public for focused integration tests. */
  async runOnce(): Promise<void> {
    if (this.working) return;
    this.working = true;
    try {
      const due = await this.deliveries.find({
        where: { status: 'pending', nextAttemptAt: LessThanOrEqual(new Date()) },
        order: { createdAt: 'ASC' },
        take: WORKER_BATCH_SIZE,
      });
      const grouped = new Map<string, TelemetryDelivery[]>();
      for (const row of due) grouped.set(row.connectorId, [...(grouped.get(row.connectorId) ?? []), row]);
      for (const [connectorId, rows] of grouped) await this.deliverBatch(connectorId, rows);
    } finally {
      this.working = false;
    }
  }

  private async deliverBatch(connectorId: string, rows: TelemetryDelivery[]): Promise<void> {
    const connector = await this.connectors.findOne({ where: { id: connectorId } });
    if (!connector || !connector.enabled) return;
    const current = new Date();
    // Claim atomically. The lock token means a second worker cannot fetch and
    // deliver a row that the first worker has just moved to `delivering`.
    const ids = rows.map((row) => row.id);
    const lockToken = randomUUID();
    await this.deliveries.createQueryBuilder().update(TelemetryDelivery)
      .set({ status: 'delivering', lockedAt: current, lockToken })
      .where('id IN (:...ids)', { ids }).andWhere('status = :status', { status: 'pending' }).execute();
    const claimed = await this.deliveries.find({ where: ids.map((id) => ({ id, status: 'delivering', lockToken })) });
    if (!claimed.length) return;
    try {
      await this.driver.deliver(connector, this.headers(connector), claimed);
      const deliveredAt = new Date();
      await this.deliveries.createQueryBuilder().update(TelemetryDelivery)
        .set({ status: 'delivered', deliveredAt, lockedAt: null, lockToken: null, lastError: null })
        .where('id IN (:...ids)', { ids: claimed.map((row) => row.id) }).andWhere('"lockToken" = :lockToken', { lockToken }).execute();
      connector.lastSuccessAt = deliveredAt;
      connector.lastError = null;
      await this.connectors.save(connector);
    } catch (error) {
      const message = this.errorMessage(error);
      for (const row of claimed) {
        const attempts = row.attempts + 1;
        row.attempts = attempts;
        row.status = attempts >= MAX_ATTEMPTS ? 'dead' : 'pending';
        row.nextAttemptAt = new Date(Date.now() + this.backoffMs(attempts));
        row.lockedAt = null;
        row.lockToken = null;
        row.lastError = message;
      }
      await this.deliveries.save(claimed);
      connector.lastFailureAt = new Date();
      connector.lastError = message;
      await this.connectors.save(connector);
    }
  }

  private async require(orgId: string | null, id: string): Promise<TelemetryConnector> {
    if (!orgId) throw new NotFoundException('connector not found');
    const row = await this.connectors.findOne({ where: { id, orgId } });
    if (!row) throw new NotFoundException('connector not found');
    return row;
  }

  private toUsageRecorded(event: UsageEvent): UsageRecordedV1 {
    return {
      type: 'usage.recorded', version: 1, id: event.id, orgId: event.orgId!, occurredAt: event.ts.toISOString(),
      data: {
        provider: event.provider, model: event.model, tokensIn: event.tokensIn, tokensOut: event.tokensOut,
        latencyMs: event.latencyMs, costUsd: Number(event.costUsd), co2g: event.co2g == null ? null : Number(event.co2g),
        toolStatus: event.toolStatus, riskLevel: event.riskLevel, classification: event.classification, host: event.host,
        // A stable pseudonym supports per-user investigations without exporting the employee identifier.
        userRef: event.userId ? createHash('sha256').update(`aeryth:${event.userId}`).digest('hex').slice(0, 24) : null,
      },
    };
  }

  private headers(row: TelemetryConnector): Record<string, string> {
    if (!row.encryptedHeaders) return {};
    try {
      return this.cleanHeaders(JSON.parse(decrypt(row.encryptedHeaders)) as Record<string, string>);
    } catch {
      throw new Error('connector headers cannot be decrypted');
    }
  }

  private cleanHeaders(headers: Record<string, string>): Record<string, string> {
    const pairs = Object.entries(headers);
    if (pairs.length > 20) throw new BadRequestException('at most 20 connector headers are allowed');
    const cleaned: Record<string, string> = {};
    for (const [name, value] of pairs) {
      if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name) || typeof value !== 'string' || value.length > 4096) {
        throw new BadRequestException('invalid connector header');
      }
      cleaned[name] = value;
    }
    return cleaned;
  }

  private toView(row: TelemetryConnector): ConnectorView {
    return { id: row.id, name: row.name, type: row.type, endpoint: row.endpoint, signals: row.signals, enabled: row.enabled, lastSuccessAt: row.lastSuccessAt, lastFailureAt: row.lastFailureAt, lastError: row.lastError, createdAt: row.createdAt, updatedAt: row.updatedAt };
  }

  private errorMessage(error: unknown): string {
    const message = error instanceof Error ? error.message : 'delivery failed';
    return message.replace(/(authorization|api[-_]?key|token)=?[^\s,]*/gi, '$1=[REDACTED]').slice(0, 500);
  }

  private backoffMs(attempts: number): number {
    return Math.min(60_000, 1_000 * 2 ** Math.min(attempts, 6)) + Math.floor(Math.random() * 250);
  }
}
