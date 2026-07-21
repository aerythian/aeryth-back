import { BadRequestException, Injectable } from '@nestjs/common';
import { SeverityNumber } from '@opentelemetry/api-logs';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { LoggerProvider, BatchLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import { TelemetryConnector } from '../entities/telemetry-connector.entity';
import { TelemetryDelivery } from '../entities/telemetry-delivery.entity';
import { UsageRecordedV1 } from './telemetry.types';

type OtlpAttributes = Record<string, string | number | boolean>;

/**
 * Vendor-neutral OTLP/HTTP Protobuf driver. Customers provide an OTel Collector,
 * Grafana Alloy, Datadog Agent, or compatible SaaS endpoint.
 */
@Injectable()
export class OtlpHttpDriver {
  async validateEndpoint(raw: string): Promise<URL> {
    let endpoint: URL;
    try {
      endpoint = new URL(raw);
    } catch {
      throw new BadRequestException('endpoint must be an absolute URL');
    }
    if (!['https:', 'http:'].includes(endpoint.protocol) || !endpoint.hostname) {
      throw new BadRequestException('endpoint must use http or https');
    }
    if (process.env.NODE_ENV === 'production' && endpoint.protocol !== 'https:') {
      throw new BadRequestException('production OTLP endpoints must use https');
    }
    // An arbitrary tenant URL is an SSRF boundary. Loopback/private destinations
    // are permitted only outside production to support local Collector tests.
    if (process.env.NODE_ENV === 'production') {
      const addresses = isIP(endpoint.hostname)
        ? [{ address: endpoint.hostname }]
        : await lookup(endpoint.hostname, { all: true, verbatim: true });
      if (addresses.some((entry) => this.isPrivateAddress(entry.address))) {
        throw new BadRequestException('endpoint must not resolve to a private network address');
      }
    }
    return endpoint;
  }

  async deliver(connector: TelemetryConnector, headers: Record<string, string>, deliveries: TelemetryDelivery[]): Promise<void> {
    await this.validateEndpoint(connector.endpoint);
    const payloads = deliveries.map((delivery) => delivery.payload as unknown as UsageRecordedV1);
    if (connector.signals.includes('logs')) await this.exportLogs(connector, headers, payloads);
    if (connector.signals.includes('metrics')) await this.exportMetrics(connector, headers, payloads);
  }

  async test(connector: TelemetryConnector, headers: Record<string, string>): Promise<void> {
    const now = new Date().toISOString();
    await this.deliver(connector, headers, [{
      id: '00000000-0000-0000-0000-000000000000', connectorId: connector.id, orgId: connector.orgId,
      sourceEventId: '00000000-0000-0000-0000-000000000000', eventType: 'usage.recorded', schemaVersion: 1,
      status: 'pending', attempts: 0, nextAttemptAt: new Date(), lockedAt: null, lockToken: null, deliveredAt: null, lastError: null,
      createdAt: new Date(), payload: {
        type: 'usage.recorded', version: 1, id: 'connector-test', orgId: connector.orgId, occurredAt: now,
        data: { provider: 'openai', model: 'connector-test', tokensIn: 1, tokensOut: 1, latencyMs: 1, costUsd: 0, co2g: 0, toolStatus: 'approved', riskLevel: null, classification: null, host: 'aeryth.test', userRef: null },
      },
    } as TelemetryDelivery]);
  }

  private async exportLogs(connector: TelemetryConnector, headers: Record<string, string>, payloads: UsageRecordedV1[]): Promise<void> {
    const exporter = new OTLPLogExporter({ url: this.signalUrl(connector.endpoint, 'logs'), headers, timeoutMillis: 10_000 });
    const provider = new LoggerProvider({
      resource: resourceFromAttributes({ 'service.name': 'aeryth', 'aeryth.connector.id': connector.id, 'aeryth.schema.version': '1' }),
      processors: [new BatchLogRecordProcessor({ exporter, scheduledDelayMillis: 60_000, exportTimeoutMillis: 10_000 })],
    });
    const logger = provider.getLogger('aeryth.telemetry');
    for (const event of payloads) {
      logger.emit({
        severityNumber: SeverityNumber.INFO,
        severityText: 'INFO',
        body: 'aeryth.ai.usage',
        attributes: this.logAttributes(event),
      });
    }
    await provider.shutdown();
  }

  private async exportMetrics(connector: TelemetryConnector, headers: Record<string, string>, payloads: UsageRecordedV1[]): Promise<void> {
    const exporter = new OTLPMetricExporter({ url: this.signalUrl(connector.endpoint, 'metrics'), headers, timeoutMillis: 10_000 });
    const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 60_000, exportTimeoutMillis: 10_000 });
    const provider = new MeterProvider({
      resource: resourceFromAttributes({ 'service.name': 'aeryth', 'aeryth.connector.id': connector.id, 'aeryth.schema.version': '1' }),
      readers: [reader],
    });
    const meter = provider.getMeter('aeryth.telemetry');
    const requests = meter.createCounter('aeryth.ai.requests', { description: 'Observed AI requests' });
    const tokens = meter.createCounter('aeryth.ai.tokens', { description: 'Observed AI tokens' });
    const cost = meter.createCounter('aeryth.ai.cost', { unit: 'USD', description: 'Observed AI cost' });
    const co2 = meter.createCounter('aeryth.ai.co2', { unit: 'g', description: 'Observed AI carbon emissions' });
    const latency = meter.createHistogram('aeryth.ai.latency', { unit: 'ms', description: 'Observed AI request latency' });
    const violations = meter.createCounter('aeryth.ai.policy_violations', { description: 'Unapproved or shadow AI requests' });
    for (const event of payloads) {
      const attrs = this.metricAttributes(event);
      requests.add(1, attrs);
      if (event.data.tokensIn != null) tokens.add(event.data.tokensIn, { ...attrs, 'aeryth.token.direction': 'input' });
      if (event.data.tokensOut != null) tokens.add(event.data.tokensOut, { ...attrs, 'aeryth.token.direction': 'output' });
      if (event.data.costUsd > 0) cost.add(event.data.costUsd, attrs);
      if (event.data.co2g != null && event.data.co2g > 0) co2.add(event.data.co2g, attrs);
      if (event.data.latencyMs != null) latency.record(event.data.latencyMs, attrs);
      if (['shadow', 'unapproved'].includes(event.data.toolStatus)) violations.add(1, attrs);
    }
    // A one-shot meter retains its accumulator after forceFlush; shutdown performs
    // the single export without accidentally reporting the same batch twice.
    await provider.shutdown();
  }

  private signalUrl(raw: string, signal: 'logs' | 'metrics'): string {
    const url = new URL(raw);
    url.pathname = `${url.pathname.replace(/\/$/, '')}/v1/${signal}`.replace(/^\/v1/, '/v1');
    return url.toString();
  }

  private logAttributes(event: UsageRecordedV1): OtlpAttributes {
    const data = event.data;
    return {
      'aeryth.event.id': event.id,
      'aeryth.event.type': event.type,
      'aeryth.event.version': event.version,
      'aeryth.event.occurred_at': event.occurredAt,
      'gen_ai.provider.name': data.provider ?? 'unknown',
      'gen_ai.request.model': data.model ?? 'unknown',
      'gen_ai.usage.input_tokens': data.tokensIn ?? 0,
      'gen_ai.usage.output_tokens': data.tokensOut ?? 0,
      'server.address': data.host,
      'aeryth.policy.status': data.toolStatus,
      'aeryth.cost.usd': data.costUsd,
      ...(data.co2g != null ? { 'aeryth.co2.grams': data.co2g } : {}),
      ...(data.latencyMs != null ? { 'aeryth.latency.ms': data.latencyMs } : {}),
      ...(data.riskLevel ? { 'aeryth.risk.level': data.riskLevel } : {}),
      ...(data.classification ? { 'aeryth.classification': data.classification } : {}),
      ...(data.userRef ? { 'aeryth.user.ref': data.userRef } : {}),
    };
  }

  private metricAttributes(event: UsageRecordedV1): OtlpAttributes {
    return {
      'gen_ai.provider.name': event.data.provider ?? 'unknown',
      'gen_ai.request.model': event.data.model ?? 'unknown',
      'aeryth.policy.status': event.data.toolStatus,
    };
  }

  private isPrivateAddress(address: string): boolean {
    if (address === '::1' || address === '0.0.0.0' || address.startsWith('fe80:') || address.startsWith('fc') || address.startsWith('fd')) return true;
    const parts = address.split('.').map(Number);
    return parts.length === 4 && (parts[0] === 10 || parts[0] === 127 || parts[0] === 0 || (parts[0] === 169 && parts[1] === 254) || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168));
  }
}
