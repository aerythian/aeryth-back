import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

jest.mock('@opentelemetry/exporter-logs-otlp-proto', () => ({ OTLPLogExporter: jest.fn() }));
jest.mock('@opentelemetry/exporter-metrics-otlp-proto', () => ({ OTLPMetricExporter: jest.fn() }));
jest.mock('@opentelemetry/resources', () => ({ resourceFromAttributes: (attributes: unknown) => attributes }));
jest.mock('@opentelemetry/sdk-logs', () => ({
  ...(() => {
    const emit = jest.fn(); const shutdown = jest.fn().mockResolvedValue(undefined);
    return { __mockLogEmit: emit, __mockLogShutdown: shutdown, BatchLogRecordProcessor: jest.fn(function (value: unknown) { return value; }), LoggerProvider: jest.fn(function () { return { getLogger: () => ({ emit }), shutdown }; }) };
  })(),
}));
jest.mock('@opentelemetry/sdk-metrics', () => ({
  ...(() => {
    const shutdown = jest.fn().mockResolvedValue(undefined); const counterAdd = jest.fn(); const histogramRecord = jest.fn();
    return { __mockMetricShutdown: shutdown, __mockCounterAdd: counterAdd, __mockHistogramRecord: histogramRecord, PeriodicExportingMetricReader: jest.fn(function (value: unknown) { return value; }), MeterProvider: jest.fn(function () { const meter = { createCounter: () => ({ add: counterAdd }), createHistogram: () => ({ record: histogramRecord }) }; return { getMeter: () => meter, shutdown }; }) };
  })(),
}));

const { OtlpHttpDriver } = require('../../src/telemetry/otlp-http.driver') as typeof import('../../src/telemetry/otlp-http.driver');
const mockLogExporter = require('@opentelemetry/exporter-logs-otlp-proto').OTLPLogExporter as jest.Mock;
const mockMetricExporter = require('@opentelemetry/exporter-metrics-otlp-proto').OTLPMetricExporter as jest.Mock;
const { __mockLogEmit: mockLogEmit, __mockLogShutdown: mockLogShutdown } = require('@opentelemetry/sdk-logs') as { __mockLogEmit: jest.Mock; __mockLogShutdown: jest.Mock };
const { __mockMetricShutdown: mockMetricShutdown, __mockCounterAdd: mockCounterAdd, __mockHistogramRecord: mockHistogramRecord } = require('@opentelemetry/sdk-metrics') as { __mockMetricShutdown: jest.Mock; __mockCounterAdd: jest.Mock; __mockHistogramRecord: jest.Mock };

describe('OtlpHttpDriver', () => {
  beforeEach(() => jest.clearAllMocks());

  it('maps a usage event into standard GenAI logs and bounded dashboard metrics', async () => {
    const driver = new OtlpHttpDriver();
    const connector: any = { id: 'connector-1', orgId: 'org-1', endpoint: 'https://otel.example/otlp', signals: ['logs', 'metrics'] };
    await driver.deliver(connector, { Authorization: 'Bearer test' }, [{
      payload: { type: 'usage.recorded', version: 1, id: 'event-1', orgId: 'org-1', occurredAt: '2026-07-21T10:00:00Z', data: { provider: 'openai', model: 'gpt-4o', tokensIn: 4, tokensOut: 5, latencyMs: 20, costUsd: 0.01, co2g: 0.1, toolStatus: 'shadow', riskLevel: 'high', classification: 'perso', host: 'api.openai.com', userRef: 'pseudonym' } },
    }] as any);
    expect(mockLogExporter).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://otel.example/otlp/v1/logs', headers: { Authorization: 'Bearer test' } }));
    expect(mockMetricExporter).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://otel.example/otlp/v1/metrics' }));
    expect(mockLogEmit).toHaveBeenCalledWith(expect.objectContaining({ body: 'aeryth.ai.usage', attributes: expect.objectContaining({ 'gen_ai.provider.name': 'openai', 'aeryth.risk.level': 'high', 'aeryth.user.ref': 'pseudonym' }) }));
    expect(mockCounterAdd).toHaveBeenCalledWith(1, expect.objectContaining({ 'aeryth.policy.status': 'shadow' }));
    expect(mockCounterAdd).toHaveBeenCalledWith(4, expect.objectContaining({ 'aeryth.token.direction': 'input' }));
    expect(mockCounterAdd).toHaveBeenCalledWith(5, expect.objectContaining({ 'aeryth.token.direction': 'output' }));
    expect(mockHistogramRecord).toHaveBeenCalledWith(20, expect.any(Object));
    expect(mockLogShutdown).toHaveBeenCalled(); expect(mockMetricShutdown).toHaveBeenCalled();
  });

  it('exports real OTLP/HTTP Protobuf logs and metrics to a Collector-compatible endpoint', async () => {
    // Run sender and receiver in one child process: Jest's worker networking
    // sandbox does not expose its listener to the OTLP Node HTTP exporter.
    const script = `
      require('ts-node/register');
      const http = require('node:http');
      const { OtlpHttpDriver } = require('./src/telemetry/otlp-http.driver');
      const received = [];
      const server = http.createServer((req, res) => { let bytes = 0; req.on('data', c => bytes += c.length); req.on('end', () => { received.push({ path: req.url, contentType: req.headers['content-type'], bytes }); res.end(); }); });
      server.listen(0, '127.0.0.1', async () => { try {
        const port = server.address().port; const driver = new OtlpHttpDriver();
        await driver.deliver({ id: 'connector-1', orgId: 'org-1', endpoint: 'http://127.0.0.1:' + port + '/otlp', signals: ['logs', 'metrics'] }, {}, [{ payload: { type: 'usage.recorded', version: 1, id: 'event-1', orgId: 'org-1', occurredAt: new Date().toISOString(), data: { provider: 'openai', model: 'gpt-4o', tokensIn: 4, tokensOut: 5, latencyMs: 20, costUsd: 0.01, co2g: 0.1, toolStatus: 'approved', riskLevel: null, classification: null, host: 'api.openai.com', userRef: 'pseudonym' } } }]);
        console.log(JSON.stringify(received)); server.close();
      } catch (error) { console.error(error); server.close(() => process.exit(1)); } });`;
    const { stdout } = await execFileAsync(process.execPath, ['-e', script], { cwd: process.cwd() });
    const received = JSON.parse(stdout.trim()) as { path: string; contentType: string; bytes: number }[];
    expect(received).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: '/otlp/v1/logs', contentType: expect.stringContaining('application/x-protobuf'), bytes: expect.any(Number) }),
      expect.objectContaining({ path: '/otlp/v1/metrics', contentType: expect.stringContaining('application/x-protobuf'), bytes: expect.any(Number) }),
    ]));
    expect(received.every((request) => request.bytes > 0)).toBe(true);
  }, 15_000);

  it('rejects private production destinations before sending data', async () => {
    const driver = new OtlpHttpDriver(); const previous = process.env.NODE_ENV; process.env.NODE_ENV = 'production';
    await expect(driver.validateEndpoint('http://127.0.0.1:4318')).rejects.toThrow('https');
    await expect(driver.validateEndpoint('https://127.0.0.1:4318')).rejects.toThrow('private');
    await expect(driver.validateEndpoint('not a url')).rejects.toThrow('absolute URL');
    process.env.NODE_ENV = previous;
  });
});
