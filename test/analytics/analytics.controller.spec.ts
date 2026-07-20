import { AnalyticsController } from '../../src/analytics/analytics.controller';
import { UserRole } from '../../src/entities/user.entity';

describe('AnalyticsController scoping', () => {
  const mode = { getMode: jest.fn(), getPolicy: jest.fn(), setMode: jest.fn() };
  it('reads and updates only the authenticated organization processing policy', async () => {
    const policy = { mode: 'full', legalBasis: 'contract', dpiaRef: 'DPIA-1', cseInformed: true, updatedAt: new Date('2026-01-01') };
    mode.getPolicy.mockResolvedValue(policy); mode.setMode.mockResolvedValue(policy);
    const controller = new AnalyticsController({} as any, mode as any);
    const req = { user: { userId: 'admin-1', role: UserRole.ADMIN, orgId: 'org-1' } } as any;
    await expect(controller.getProcessingPolicy(req)).resolves.toMatchObject({ mode: 'full', dpiaRef: 'DPIA-1' });
    await controller.setProcessingPolicy({ mode: 'rgpd' } as any, req);
    expect(mode.getPolicy).toHaveBeenCalledWith('org:org-1');
    expect(mode.setMode).toHaveBeenCalledWith({ mode: 'rgpd' }, 'admin-1', 'org:org-1');
  });
  it('ignores a regular user supplied filter and resolves identity server-side', async () => {
    const analytics = { resolveSelfIds: jest.fn().mockResolvedValue(['member-1']), summary: jest.fn().mockResolvedValue({}) };
    const controller = new AnalyticsController(analytics as any, mode as any);
    await controller.summary({ user: { role: UserRole.USER, orgId: 'org-1', email: 'user@example.com' } } as any, 'member-2');
    expect(analytics.resolveSelfIds).toHaveBeenCalledWith('org-1', 'user@example.com');
    expect(analytics.summary).toHaveBeenCalledWith('org-1', ['member-1']);
  });

  it('permits a privileged team filter and clamps requested days', async () => {
    const analytics = { summary: jest.fn(), timeseries: jest.fn().mockResolvedValue([]), resolveSelfIds: jest.fn() };
    const controller = new AnalyticsController(analytics as any, mode as any);
    const req = { user: { role: UserRole.ADMIN, orgId: 'org-1', email: 'admin@example.com' } } as any;
    await controller.summary(req, ' one, , two ');
    await controller.timeseries(req, '9999', 'one,two');
    expect(analytics.summary).toHaveBeenCalledWith('org-1', ['one', 'two']);
    expect(analytics.timeseries).toHaveBeenCalledWith('org-1', 365, ['one', 'two']);
  });

  it('passes organization scope to privileged analytics reports and pins a regular-user drill-down', async () => {
    const analytics: any = { resolveSelfIds: jest.fn().mockResolvedValue(['self']), usersBreakdown: jest.fn(), toolStatusBreakdown: jest.fn(), modelsBreakdown: jest.fn(), modelsTimeseries: jest.fn(), riskSummary: jest.fn(), shadowHosts: jest.fn(), riskByProvider: jest.fn(), riskByModel: jest.fn(), riskTimeseries: jest.fn(), promptUsers: jest.fn(), sensitiveCategories: jest.fn(), userModels: jest.fn(), userShadowHosts: jest.fn() };
    const controller = new AnalyticsController(analytics, mode as any); const admin = { user: { role: UserRole.ADMIN, orgId: 'org-1', email: 'a@example.com' } } as any; const user = { user: { role: UserRole.USER, orgId: 'org-1', email: 'u@example.com' } } as any;
    await controller.usersBreakdown(admin); await controller.toolStatus(admin); await controller.modelsBreakdown(admin); await controller.modelsTimeseries(admin, '2'); await controller.riskSummary(admin); await controller.shadowHosts(admin); await controller.riskByProvider(admin); await controller.riskByModel(admin); await controller.riskTimeseries(admin, '0'); await controller.promptUsers(admin); await controller.promptCategories(admin); await controller.userModels(user, 'other'); await controller.userShadowHosts(user, 'other');
    expect(analytics.usersBreakdown).toHaveBeenCalledWith('org-1'); expect(analytics.modelsTimeseries).toHaveBeenCalledWith('org-1', 2); expect(analytics.riskTimeseries).toHaveBeenCalledWith('org-1', 30);
    expect(analytics.riskByProvider).toHaveBeenCalledWith('org-1'); expect(analytics.riskByModel).toHaveBeenCalledWith('org-1');
    expect(analytics.userModels).toHaveBeenCalledWith('org-1', 'self'); expect(analytics.userShadowHosts).toHaveBeenCalledWith('org-1', 'self');
  });
});
