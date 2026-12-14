import { AnalyticsController } from '../../src/analytics/analytics.controller';
import { AnalyticsService } from '../../src/analytics/analytics.service';

describe('Usage evaluation', () => {
  it('scopes the snapshot to the session organization and requested workspace, without reading content', async () => {
    const totals = { requests: '9', exceptions: '2', sensitive: '1', costUsd: '3.500000' };
    const query = jest.fn().mockResolvedValue([
      { group: 'total', ...totals }, { group: 'model', name: null, ...totals },
      { group: 'model', name: 'local', ...totals }, { group: 'workspace', name: 'Engineering', ...totals },
      { group: 'workload', name: 'review', ...totals }, { group: 'domain', name: 'local.example', ...totals },
    ]);
    const service = new AnalyticsService({ query } as any, {} as any, {} as any, {} as any);
    const controller = new AnalyticsController(service, {} as any);
    const req = { user: { orgId: 'org' } } as any;
    const report = await controller.evaluation(req, '7', 'workspace');
    expect(query).toHaveBeenCalledWith(expect.stringContaining('e."orgId" = $1'), ['org', 7, 'workspace']);
    expect(query.mock.calls[0][0]).toContain('COALESCE(e."workspaceId", m."workspaceId")');
    expect(query.mock.calls[0][0]).not.toContain('raw_prompts');
    expect(report.totals).toEqual({ requests: 9, exceptions: 2, sensitive: 1, costUsd: 3.5 });
    expect(report.models).toEqual([{ name: 'local', ...report.totals }]);
    expect(report.workspaces[0].name).toBe('Engineering');
    expect(report.workloads[0].name).toBe('review');
    expect(report.domains[0].name).toBe('local.example');
    query.mockResolvedValue([]);
    expect((await controller.evaluation(req, '999')).totals.requests).toBe(0);
    expect(query).toHaveBeenLastCalledWith(expect.any(String), ['org', 30, null]);
  });

  it('applies catalog classification to gateway events and ignores caller-supplied identity', async () => {
    const repo = { create: (event: unknown) => event, save: jest.fn(async (event) => event) };
    const pricing = { computeCostUsd: () => 1.25, computeCo2g: () => 0 };
    const catalog = { classifyUsage: jest.fn().mockResolvedValue('unapproved') };
    const service = new AnalyticsService(repo as any, {} as any, {} as any, pricing as any, catalog as any);
    const event = await service.recordUsage({ userId: 'ignored', toolStatus: 'approved', host: 'local.example', ts: new Date().toISOString() }, 'org', 'actor');
    expect(event).toMatchObject({ orgId: 'org', userId: 'actor', toolStatus: 'unapproved', costUsd: '1.250000' });
  });
});
