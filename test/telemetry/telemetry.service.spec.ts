import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TelemetryService } from '../../src/telemetry/telemetry.service';

const connector = (overrides: Record<string, unknown> = {}) => ({
  id: 'connector-1', orgId: 'org-1', name: 'Collector', type: 'otlp_http', endpoint: 'https://otel.example/otlp', encryptedHeaders: null,
  signals: ['logs', 'metrics'], enabled: true, lastSuccessAt: null, lastFailureAt: null, lastError: null, createdAt: new Date(), updatedAt: new Date(), ...overrides,
});

describe('TelemetryService', () => {
  function setup() {
    const connectors: any = { create: jest.fn((value) => value), save: jest.fn(async (value) => ({ id: 'connector-1', createdAt: new Date(), updatedAt: new Date(), ...value })), find: jest.fn(), findOne: jest.fn(), remove: jest.fn() };
    const query = { update: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), execute: jest.fn().mockResolvedValue({}) };
    const deliveries: any = { find: jest.fn(), count: jest.fn().mockResolvedValue(0), create: jest.fn((value) => value), save: jest.fn(), createQueryBuilder: jest.fn(() => query) };
    const driver = { validateEndpoint: jest.fn().mockResolvedValue(new URL('https://otel.example')), test: jest.fn(), deliver: jest.fn() };
    const service = new TelemetryService(connectors, deliveries, driver as any);
    return { service, connectors, deliveries, driver, query };
  }

  it('creates a scoped connector with encrypted write-only headers', async () => {
    const { service, connectors, driver } = setup();
    const result = await service.create('org-1', { name: ' Collector ', endpoint: 'https://otel.example/otlp', headers: { Authorization: 'Bearer secret' } });
    expect(driver.validateEndpoint).toHaveBeenCalledWith('https://otel.example/otlp');
    expect(connectors.create).toHaveBeenCalledWith(expect.objectContaining({ orgId: 'org-1', name: 'Collector', encryptedHeaders: expect.any(String) }));
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('fails closed for missing or cross-tenant connectors', async () => {
    const { service, connectors } = setup();
    connectors.findOne.mockResolvedValue(null);
    await expect(service.get('org-1', 'missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.create(null, { name: 'x', endpoint: 'https://otel.example' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lists, updates, deletes, tests, and reports only owned connectors', async () => {
    const { service, connectors, deliveries, driver } = setup();
    const row = connector({ encryptedHeaders: null });
    connectors.find.mockResolvedValue([row]); connectors.findOne.mockResolvedValue(row);
    deliveries.count.mockResolvedValue(3);
    await expect(service.list('org-1')).resolves.toHaveLength(1);
    await expect(service.update('org-1', 'connector-1', { name: ' New ', endpoint: 'https://new.example', signals: ['logs'], enabled: false })).resolves.toMatchObject({ name: 'New', enabled: false, signals: ['logs'] });
    await expect(service.test('org-1', 'connector-1')).resolves.toEqual({ ok: true, message: 'OTLP test event delivered' });
    await expect(service.health('org-1', 'connector-1')).resolves.toMatchObject({ pendingDeliveries: 3 });
    await expect(service.remove('org-1', 'connector-1')).resolves.toEqual({ ok: true });
    expect(driver.validateEndpoint).toHaveBeenCalledWith('https://new.example');
    expect(driver.test).toHaveBeenCalledWith(expect.objectContaining({ id: 'connector-1' }), {});
    expect(connectors.remove).toHaveBeenCalledWith(row);
  });

  it('records a sanitized failed test and rejects malformed headers', async () => {
    const { service, connectors, driver } = setup();
    const row = connector(); connectors.findOne.mockResolvedValue(row); driver.test.mockRejectedValue(new Error('token=raw-secret refused'));
    await expect(service.test('org-1', 'connector-1')).resolves.toEqual(expect.objectContaining({ ok: false, message: expect.stringContaining('[REDACTED]') }));
    await expect(service.create('org-1', { name: 'bad', endpoint: 'https://otel.example', headers: { 'bad header': 'x' } })).rejects.toBeInstanceOf(BadRequestException);
    expect(row.lastError).not.toContain('raw-secret');
  });

  it('creates exactly one durable delivery per active connector inside the analytics transaction', async () => {
    const { service } = setup();
    const connectorRepo = { find: jest.fn().mockResolvedValue([connector(), connector({ id: 'connector-2' })]) };
    const deliveryRepo = { create: jest.fn((value) => value), save: jest.fn(async (value) => value) };
    const manager = { getRepository: jest.fn().mockReturnValueOnce(connectorRepo).mockReturnValueOnce(deliveryRepo) } as any;
    await service.enqueueUsageRecorded(manager, { id: 'event-1', orgId: 'org-1', provider: 'openai', model: 'gpt-4o', tokensIn: 4, tokensOut: 5, latencyMs: 12, costUsd: '0.1', co2g: '0.2', toolStatus: 'approved', riskLevel: null, classification: null, host: 'api.openai.com', userId: 'employee-7', ts: new Date('2026-07-21T10:00:00Z') } as any);
    expect(deliveryRepo.save).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ sourceEventId: 'event-1', eventType: 'usage.recorded', orgId: 'org-1' })]));
    expect(deliveryRepo.save.mock.calls[0][0]).toHaveLength(2);
    expect(deliveryRepo.save.mock.calls[0][0][0].payload.data.userRef).toMatch(/^[a-f0-9]{24}$/);
  });

  it('marks successful batches delivered and stores connector health', async () => {
    const { service, connectors, deliveries, driver } = setup();
    const row = { id: 'delivery-1', connectorId: 'connector-1', status: 'pending', nextAttemptAt: new Date(0), createdAt: new Date(), attempts: 0 };
    deliveries.find.mockResolvedValueOnce([row]).mockResolvedValueOnce([{ ...row, status: 'delivering' }]);
    connectors.findOne.mockResolvedValue(connector());
    await service.runOnce();
    expect(driver.deliver).toHaveBeenCalledWith(expect.objectContaining({ id: 'connector-1' }), {}, expect.arrayContaining([expect.objectContaining({ id: 'delivery-1' })]));
    expect(connectors.save).toHaveBeenCalledWith(expect.objectContaining({ lastSuccessAt: expect.any(Date), lastError: null }));
  });

  it('requeues transient failures with a sanitized error and records health', async () => {
    const { service, connectors, deliveries, driver } = setup();
    const row = { id: 'delivery-1', connectorId: 'connector-1', status: 'pending', nextAttemptAt: new Date(0), createdAt: new Date(), attempts: 0 };
    deliveries.find.mockResolvedValueOnce([row]).mockResolvedValueOnce([{ ...row, status: 'delivering', attempts: 0 }]);
    connectors.findOne.mockResolvedValue(connector()); driver.deliver.mockRejectedValue(new Error('authorization=super-secret timeout'));
    await service.runOnce();
    expect(deliveries.save).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ status: 'pending', attempts: 1, lastError: expect.stringContaining('[REDACTED]') })]));
    expect(connectors.save).toHaveBeenCalledWith(expect.objectContaining({ lastFailureAt: expect.any(Date), lastError: expect.not.stringContaining('super-secret') }));
  });

  it('does not let a second worker claim a delivery owned by another lock token', async () => {
    const { service, connectors, deliveries, driver, query } = setup();
    const row = { id: 'delivery-1', connectorId: 'connector-1', status: 'pending', nextAttemptAt: new Date(0), createdAt: new Date(), attempts: 0 };
    deliveries.find.mockResolvedValueOnce([row]).mockResolvedValueOnce([]);
    connectors.findOne.mockResolvedValue(connector());
    await service.runOnce();
    expect(driver.deliver).not.toHaveBeenCalled();
    expect(query.set).toHaveBeenCalledWith(expect.objectContaining({ status: 'delivering', lockToken: expect.any(String) }));
  });
});
