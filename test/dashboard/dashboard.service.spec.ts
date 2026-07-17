import { DashboardService } from '../../src/dashboard/dashboard.service';

function queryBuilder(row: Record<string, string>) {
  const qb: Record<string, jest.Mock> = {} as any;
  for (const name of ['select', 'addSelect', 'where', 'andWhere', 'groupBy', 'orderBy', 'limit']) qb[name] = jest.fn().mockReturnValue(qb);
  qb.getRawOne = jest.fn().mockResolvedValue(row);
  return qb;
}

describe('DashboardService tenant scoping', () => {
  it('fails closed without an organization and computes risk from scoped rows', async () => {
    const qb = queryBuilder({ prompts: '10', users: '2', models: '3', conversations: '4', sensitive: '3' });
    const events = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    const service = new DashboardService(events as any, {} as any);
    await expect(service.stats(30, null, null)).resolves.toEqual({ activeUsers: 2, totalPrompts: 10, totalConversations: 4, modelsUsed: 3, sensitivePrompts: 3, riskScore: 30 });
    expect(qb.andWhere).toHaveBeenCalledWith('1 = 0');
  });

  it('adds organization and optional team constraints to every dashboard aggregate', async () => {
    const qb = queryBuilder({ prompts: '0', users: '0', models: '0', conversations: '0', sensitive: '0' });
    const events = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    const service = new DashboardService(events as any, {} as any);
    await service.stats(7, 'org-1', ['m1', 'm2']);
    expect(qb.andWhere).toHaveBeenCalledWith('e.orgId = :orgId', { orgId: 'org-1' });
    expect(qb.andWhere).toHaveBeenCalledWith('e."userId" IN (:...userIds)', { userIds: ['m1', 'm2'] });
  });

  it('treats an empty team as an empty result set', async () => {
    const qb = queryBuilder({}); const events = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    const service = new DashboardService(events as any, {} as any);
    await service.stats(7, 'org-1', []);
    expect(qb.andWhere).toHaveBeenCalledWith('1 = 0');
  });

  it('returns zero-filled usage/model series and safely enriches unknown users', async () => {
    const builders = Array.from({ length: 8 }, () => {
      const value: any = {};
      for (const name of ['select', 'addSelect', 'where', 'andWhere', 'groupBy', 'addGroupBy', 'orderBy', 'limit']) value[name] = jest.fn().mockReturnValue(value);
      value.getRawMany = jest.fn().mockResolvedValue([]); return value;
    });
    const events = { createQueryBuilder: jest.fn(() => builders.shift()) };
    const usersQb: any = { where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), getMany: jest.fn().mockResolvedValue([]) };
    const users = { createQueryBuilder: jest.fn().mockReturnValue(usersQb) };
    const service = new DashboardService(events as any, users as any);
    await expect(service.usage(2, 'org-1', null)).resolves.toHaveLength(2);
    await expect(service.models(2, 'org-1', null)).resolves.toEqual([]);
    await expect(service.topUsers(2, 10, 'org-1', null)).resolves.toEqual([]);
  });

  it('maps populated model trends and known users without crossing organization identity data', async () => {
    const builder = (rows: unknown[]) => {
      const qb: any = {};
      for (const name of ['select', 'addSelect', 'where', 'andWhere', 'groupBy', 'addGroupBy', 'orderBy', 'limit']) qb[name] = jest.fn().mockReturnValue(qb);
      qb.getRawMany = jest.fn().mockResolvedValue(rows);
      return qb;
    };
    const totals = builder([{ model: 'claude-3', provider: 'anthropic', requests: '8', users: '2' }]);
    const trends = builder([{ model: 'claude-3', date: new Date().toISOString().slice(0, 10), count: '3' }]);
    const top = builder([{ userId: 'staff@example.com', prompts: '4', activeDays: '2', conversations: '3', sensitive: '1', lastActivity: '2026-01-02T00:00:00.000Z' }]);
    const events = { createQueryBuilder: jest.fn().mockReturnValueOnce(totals).mockReturnValueOnce(trends).mockReturnValueOnce(top) };
    const userQb = { where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), getMany: jest.fn().mockResolvedValue([{ id: 'u1', email: 'staff@example.com', firstName: 'Staff', lastName: 'Member', metadata: { team: 'platform' } }]) };
    const service = new DashboardService(events as any, { createQueryBuilder: jest.fn().mockReturnValue(userQb) } as any);
    await expect(service.models(1, 'org-1', null)).resolves.toEqual([expect.objectContaining({ provider: 'Anthropic', requests: 8, share: 100, trend: [3] })]);
    await expect(service.topUsers(1, 10, 'org-1', null)).resolves.toEqual([expect.objectContaining({ id: 'u1', name: 'Staff Member', team: 'platform', riskScore: 25, totalConversations: 3 })]);
    expect(userQb.where).toHaveBeenCalledWith('u.orgId = :orgId', { orgId: 'org-1' });
  });

  it('joins UUID-backed users safely and normalizes every provider category', async () => {
    const make = (rows: unknown[]) => {
      const qb: any = {}; for (const name of ['select', 'addSelect', 'where', 'andWhere', 'groupBy', 'addGroupBy', 'orderBy', 'limit']) qb[name] = jest.fn().mockReturnValue(qb);
      qb.getRawMany = jest.fn().mockResolvedValue(rows); return qb;
    };
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    const top = make([{ userId: uuid, prompts: '0', activeDays: '1', conversations: '1', sensitive: '0', lastActivity: '2026-01-02T00:00:00.000Z' }]);
    const totals = make([{ model: 'gemini-2', provider: '', requests: '1', users: '1' }, { model: 'mistral-large', provider: 'mistral', requests: '1', users: '1' }, { model: 'deepseek-v3', provider: 'deepseek', requests: '1', users: '1' }, { model: 'custom', provider: 'vendorx', requests: '1', users: '1' }]);
    const trends = make([]);
    const events = { createQueryBuilder: jest.fn().mockReturnValueOnce(top).mockReturnValueOnce(totals).mockReturnValueOnce(trends) };
    const userQb = { where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), getMany: jest.fn().mockResolvedValue([{ id: uuid, email: 'uuid@example.com', firstName: '', lastName: '', metadata: { department: 'security' } }]) };
    const service = new DashboardService(events as any, { createQueryBuilder: jest.fn().mockReturnValue(userQb) } as any);
    await expect(service.topUsers(1, 1, 'org-1', null)).resolves.toEqual([expect.objectContaining({ name: 'uuid@example.com', team: 'security', riskScore: 0 })]);
    await expect(service.models(1, 'org-1', null)).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ model: 'gemini-2', provider: 'Google' }), expect.objectContaining({ model: 'mistral-large', provider: 'Mistral' }), expect.objectContaining({ model: 'deepseek-v3', provider: 'DeepSeek' }), expect.objectContaining({ model: 'custom', provider: 'Vendorx' })]));
    expect(userQb.andWhere).toHaveBeenCalledWith('(u.email IN (:...ids) OR u.id IN (:...uuidIds))', { ids: [uuid], uuidIds: [uuid] });
  });
});
