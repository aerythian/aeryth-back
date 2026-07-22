import { AnalyticsService } from '../../src/analytics/analytics.service';

describe('AnalyticsService.ingest', () => {
  const dto = { eventRef: 'proxy-event-1', userId: 'member-1', toolStatus: 'approved', host: 'api.example.com', ts: '2026-07-14T10:00:00.000Z' };

  it('returns an existing event for an idempotent event reference', async () => {
    const existing = { id: 'event-db-id', eventRef: dto.eventRef };
    const repo = { findOne: jest.fn().mockResolvedValue(existing), create: jest.fn(), save: jest.fn() } as any;
    const service = new AnalyticsService(repo, {} as any, {} as any, {} as any);

    await expect(service.ingest(dto)).resolves.toBe(existing);
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('stores the upstream reference so content classification can correlate it', async () => {
    const repo = { findOne: jest.fn().mockResolvedValue(null), create: jest.fn((value) => value), save: jest.fn(async (value) => ({ id: 'new-event', ...value })) } as any;
    const pricing = { computeCostUsd: jest.fn().mockReturnValue(0), computeCo2g: jest.fn().mockReturnValue(0) } as any;
    const service = new AnalyticsService(repo, { findOne: jest.fn().mockResolvedValue({ accountId: 'org-1' }) } as any, { resolveByHash: jest.fn() } as any, pricing);

    await expect(service.ingest(dto)).resolves.toMatchObject({ eventRef: dto.eventRef, orgId: 'org-1' });
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ eventRef: dto.eventRef }));
  });

  it('stores the organization policy classification instead of trusting the proxy status', async () => {
    const repo = { findOne: jest.fn().mockResolvedValue(null), create: jest.fn((value) => value), save: jest.fn(async (value) => value) } as any;
    const members = { findOne: jest.fn().mockResolvedValue({ accountId: 'org-1' }) } as any;
    const pricing = { computeCostUsd: jest.fn().mockReturnValue(0), computeCo2g: jest.fn().mockReturnValue(0) } as any;
    const catalog = { classifyUsage: jest.fn().mockResolvedValue('unapproved') } as any;
    const service = new AnalyticsService(repo, members, { resolveByHash: jest.fn() } as any, pricing, catalog);

    await expect(service.ingest({ ...dto, provider: 'openai', model: 'gpt-4o' })).resolves.toMatchObject({
      orgId: 'org-1',
      toolStatus: 'unapproved',
    });
    expect(catalog.classifyUsage).toHaveBeenCalledWith('org-1', {
      provider: 'openai',
      model: 'gpt-4o',
      host: dto.host,
      detectedStatus: 'approved',
    });
  });
});

describe('AnalyticsService.ingestFromKey', () => {
  const relayEvent = { ts: 1_784_822_400_000, host: 'api.anthropic.com', toolStatus: 'unknown', model: 'claude-sonnet-4-6' };

  function service() {
    const repo = { create: jest.fn((value) => value), save: jest.fn(async (value) => value) } as any;
    const pricing = { computeCostUsd: jest.fn().mockReturnValue(0), computeCo2g: jest.fn().mockReturnValue(0) } as any;
    return { repo, service: new AnalyticsService(repo, {} as any, {} as any, pricing) };
  }

  // The workspace comes from the key. Deriving it from the member missed machine keys
  // (no member) and unattached members: the workspace stayed "waiting" despite the usage.
  it('stamps the key workspace on a nominative key', async () => {
    const { service: svc } = service();
    const key = { workspaceId: 'ws-1', accountId: 'org-1', memberId: 'm1' } as any;
    await expect(svc.ingestFromKey(key, relayEvent as any)).resolves.toMatchObject({ workspaceId: 'ws-1', orgId: 'org-1', userId: 'm1' });
  });

  it('stamps the key workspace on a machine key too, with account-level attribution', async () => {
    const { service: svc } = service();
    const key = { workspaceId: 'ws-1', accountId: 'org-1', memberId: null } as any;
    await expect(svc.ingestFromKey(key, relayEvent as any)).resolves.toMatchObject({ workspaceId: 'ws-1', userId: 'member:org-1' });
  });
});

describe('AnalyticsService reporting queries', () => {
  function qb() {
    const value: any = {};
    for (const name of ['select', 'addSelect', 'where', 'andWhere', 'groupBy', 'addGroupBy', 'having', 'orderBy', 'addOrderBy', 'limit']) value[name] = jest.fn().mockReturnValue(value);
    value.getRawOne = jest.fn().mockResolvedValue({ cnt: '0', cost: '0', co2: '0', tokens: '0', users: '0', count: '0' });
    value.getRawMany = jest.fn().mockResolvedValue([]);
    return value;
  }

  it('executes every analytics report with fail-closed organization constraints', async () => {
    const allBuilders = Array.from({ length: 40 }, qb); const builders = [...allBuilders]; const repo = { createQueryBuilder: jest.fn(() => builders.shift()), findOne: jest.fn() } as any;
    const service = new AnalyticsService(repo, { find: jest.fn().mockResolvedValue([]), findOne: jest.fn() } as any, {} as any, {} as any);
    await service.queryUsage(null, { groupBy: 'model' }); await service.summary(null); await service.timeseries(null, 2); await service.usersBreakdown(null); await service.userModels(null, 'u'); await service.userShadowHosts(null, 'u'); await service.toolStatusBreakdown(null); await service.modelsBreakdown(null); await service.modelsTimeseries(null, 2); await service.riskSummary(null); await service.shadowHosts(null); await service.shadowUsers(null); await service.riskByProvider(null); await service.riskByModel(null); await service.promptUsers(null); await service.sensitiveCategories(null); await service.riskTimeseries(null, 2);
    expect(repo.createQueryBuilder).toHaveBeenCalled();
    expect(allBuilders.some((b) => b.andWhere.mock.calls.some((call: unknown[]) => call[0] === '1 = 0'))).toBe(true);
  });

  it('maps populated reporting rows and applies caller-owned filters', async () => {
    const builder = (one: any = null, many: any[] = []) => {
      const value: any = {};
      for (const name of ['select', 'addSelect', 'where', 'andWhere', 'groupBy', 'addGroupBy', 'having', 'orderBy', 'addOrderBy', 'limit']) value[name] = jest.fn().mockReturnValue(value);
      value.getRawOne = jest.fn().mockResolvedValue(one); value.getRawMany = jest.fn().mockResolvedValue(many);
      return value;
    };
    const builders = [
      builder({ cnt: '2', cost: '1.2', co2: '3.4', tokens: '5' }), builder(null, [{ key: 'gpt-4', count: '2', cost: '1.2', co2: '3.4', tokens: '5' }]),
      builder({ cost: '2', co2: '3', tokens: '4', cnt: '5', users: '1' }), builder(null, [{ model: 'gpt-4', count: '5', cost: '2' }]), builder({ cnt: '2' }), builder(null, [{ userId: 'm1', cost: '2' }]),
      builder(null, [{ date: '2026-01-01', count: '2', cost: '1', tokens: '3' }]), builder(null, [{ userId: 'm1', count: '2', cost: '1', co2: '2', tokens: '3', models: '1', shadow: '1' }]),
      builder(null, [{ model: 'gpt', provider: 'openai', count: '2', cost: '1', tokens: '3' }]), builder(null, [{ host: 'shadow.example', provider: 'x', count: '2', tokensIn: '3', cost: '1' }]), builder(null, [{ status: 'approved', count: '2' }]),
      builder(null, [{ model: 'gpt', provider: 'openai', requests: '2', users: '1', cost: '1', co2: '2', tin: '3', tout: '4', latency: '5.6', shadow: '1' }]), builder(null, [{ date: '2026-01-01', model: 'gpt', count: '2' }]),
      builder({ total: '5', approved: '1', unapproved: '1', shadow: '2', unknown: '1', policyUsers: '3', policyDestinations: '2', policyTokensIn: '8', policyCost: '4', shadowCost: '3', shadowTokensIn: '4', persoEvents: '1', shadowUsers: '2', shadowHosts: '1' }), builder(null, [{ classification: 'perso', count: '1' }]),
      builder(null, [{ host: 'shadow.example', provider: 'x', count: '2', cost: '1', tokensIn: '3', users: '1' }]), builder(null, [{ userId: 'm1', count: '2', cost: '1', hosts: '1', tokensIn: '3', perso: '1', total: '4' }]),
      builder(null, [{ provider: 'openai', approved: '1', unapproved: '1', shadow: '2', unknown: '1', total: '5' }]), builder(null, [{ model: 'gpt', provider: 'openai', approved: '1', unapproved: '1', shadow: '2', unknown: '1', total: '5' }]), builder(null, [{ userId: 'm1', total: '4', perso: '1', ambigu: '1', pro: '2', sensitive: '1', captured: '2', avgSens: '4.6' }]), builder(null, [{ date: '2026-01-01', approved: '1', unapproved: '1', shadow: '2', unknown: '1' }]),
    ];
    const repo: any = { createQueryBuilder: jest.fn(() => builders.shift()), query: jest.fn().mockResolvedValue([{ category: 'pii', count: '2' }]) };
    const members = { find: jest.fn().mockResolvedValue([{ id: 'm1' }]) };
    const service = new AnalyticsService(repo, members as any, {} as any, {} as any);

    await expect(service.resolveSelfIds('org-1', 'Me@Example.com')).resolves.toEqual(['m1']);
    await expect(service.queryUsage('org-1', { groupBy: 'model', limit: 500, provider: 'openai' })).resolves.toMatchObject({ totals: { eventCount: 2, totalCostUsd: 1.2 }, groups: [{ key: 'gpt-4', tokens: 5 }] });
    await expect(service.summary('org-1', ['m1'])).resolves.toMatchObject({ eventCount: 5, shadowToolCount: 2, byModel: [{ provider: 'openai' }] });
    await expect(service.timeseries('org-1', 7, ['m1'])).resolves.toEqual([{ date: '2026-01-01', eventCount: 2, costUsd: 1, tokens: 3 }]);
    await expect(service.usersBreakdown('org-1')).resolves.toEqual([expect.objectContaining({ modelCount: 1, shadowCount: 1 })]);
    await expect(service.userModels('org-1', 'm1')).resolves.toEqual([expect.objectContaining({ tokens: 3 })]);
    await expect(service.userShadowHosts('org-1', 'm1')).resolves.toEqual([expect.objectContaining({ tokensIn: 3 })]);
    await expect(service.toolStatusBreakdown('org-1')).resolves.toEqual([{ status: 'approved', count: 2 }]);
    await expect(service.modelsBreakdown('org-1')).resolves.toEqual([expect.objectContaining({ tokens: 7, avgLatencyMs: 6 })]);
    await expect(service.modelsTimeseries('org-1', 7)).resolves.toEqual([{ date: '2026-01-01', model: 'gpt', eventCount: 2 }]);
    await expect(service.riskSummary('org-1')).resolves.toMatchObject({ unapprovedEvents: 1, policyViolationEvents: 3, policyViolationShare: 0.6, policyViolationUsers: 3, policyViolationDestinations: 2, policyViolationTokensIn: 8, policyViolationCostUsd: 4, shadowShare: 0.4, personalUseShare: 0.2, classification: [{ classification: 'perso', count: 1 }] });
    await expect(service.shadowHosts('org-1')).resolves.toEqual([expect.objectContaining({ userCount: 1 })]);
    await expect(service.shadowUsers('org-1')).resolves.toEqual([expect.objectContaining({ personalUseEvents: 1 })]);
    await expect(service.riskByProvider('org-1')).resolves.toEqual([{ provider: 'openai', approved: 1, unapproved: 1, shadow: 2, unknown: 1, total: 5 }]);
    await expect(service.riskByModel('org-1')).resolves.toEqual([{ model: 'gpt', provider: 'openai', approved: 1, unapproved: 1, shadow: 2, unknown: 1, total: 5 }]);
    await expect(service.promptUsers('org-1')).resolves.toEqual([expect.objectContaining({ avgSensitivity: 5, professionalEvents: 2 })]);
    await expect(service.sensitiveCategories('org-1')).resolves.toEqual([{ category: 'pii', count: 2 }]);
    await expect(service.riskTimeseries('org-1', 7)).resolves.toEqual([{ date: '2026-01-01', approved: 1, unapproved: 1, shadow: 2, unknown: 1 }]);
    expect(members.find).toHaveBeenCalledWith({ where: { accountId: 'org-1', email: expect.anything() } });
  });

  it('uses API-key ownership and resolves duplicate insert races without trusting client identity', async () => {
    const existing = { id: 'persisted', eventRef: 'e1' };
    const repo: any = { findOne: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(existing), create: jest.fn((v) => v), save: jest.fn().mockRejectedValue(new Error('duplicate')) };
    const service = new AnalyticsService(repo, {} as any, { resolveByHash: jest.fn().mockResolvedValue({ employeeId: 'member-1', orgId: 'org-1', apiKeyId: 'key-1' }) } as any, { computeCostUsd: jest.fn().mockReturnValue(1), computeCo2g: jest.fn().mockReturnValue(2) } as any);
    await expect(service.ingest({ eventRef: 'e1', apiKeyHash: 'hash', userId: 'untrusted', toolStatus: 'approved', host: 'h', ts: '2026-01-01T00:00:00.000Z' } as any)).resolves.toBe(existing);
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ orgId: 'org-1', userId: 'member-1', apiKeyId: 'key-1' }));
  });
});
