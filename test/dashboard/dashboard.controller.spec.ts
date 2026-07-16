import { DashboardController } from '../../src/dashboard/dashboard.controller';
import { UserRole } from '../../src/entities/user.entity';

describe('DashboardController', () => {
  it('pins standard users to server-resolved member ids and normalizes days', async () => {
    const dashboard = { stats: jest.fn(), usage: jest.fn(), models: jest.fn(), topUsers: jest.fn() };
    const analytics = { resolveSelfIds: jest.fn().mockResolvedValue(['member-1']) };
    const controller = new DashboardController(dashboard as any, analytics as any);
    const req = { user: { role: UserRole.USER, orgId: 'org-1', email: 'user@example.com' } } as any;
    await controller.stats(req, '-2'); await controller.usage(req, 'bad'); await controller.models(req, '7'); await controller.topUsers(req, '5', '3');
    expect(dashboard.stats).toHaveBeenCalledWith(30, 'org-1', ['member-1']);
    expect(dashboard.usage).toHaveBeenCalledWith(30, 'org-1', ['member-1']);
    expect(dashboard.models).toHaveBeenCalledWith(7, 'org-1', ['member-1']);
    expect(dashboard.topUsers).toHaveBeenCalledWith(5, 3, 'org-1', ['member-1']);
  });
  it('does not ask for member identities for privileged dashboard users', async () => {
    const dashboard = { stats: jest.fn() }; const analytics = { resolveSelfIds: jest.fn() };
    const controller = new DashboardController(dashboard as any, analytics as any);
    await controller.stats({ user: { role: UserRole.DPO, orgId: 'org-1', email: 'dpo@example.com' } } as any, undefined);
    expect(dashboard.stats).toHaveBeenCalledWith(30, 'org-1', null);
    expect(analytics.resolveSelfIds).not.toHaveBeenCalled();
  });
});
