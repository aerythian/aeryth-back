import { OrgController } from '../../src/org/org.controller';

describe('OrgController identity scoping', () => {
  it('forwards the authenticated user id to every organization operation', async () => {
    const org = Object.fromEntries(['getAccountForUser', 'setPlan', 'listWorkspaces', 'createWorkspace', 'getWorkspace', 'deleteWorkspace', 'listKeys', 'createKey', 'revokeKey', 'listMembers', 'listWorkspaceMembers', 'inviteMember', 'setMemberRole', 'moveMember', 'removeMember'].map((key) => [key, jest.fn()]));
    const c = new OrgController(org as any); const req = { user: { userId: 'admin-1' } } as any;
    c.account(req); c.setPlan(req, { plan: 'business' }); c.listWorkspaces(req); c.createWorkspace(req, { name: 'team' }); c.getWorkspace(req, 'ws'); c.deleteWorkspace(req, 'ws'); c.listKeys(req, 'ws'); c.createKey(req, 'ws', { label: 'key', memberId: 'm1', openRouterKey: 'or-key' }); c.revokeKey(req, 'key'); c.listMembers(req); c.listWorkspaceMembers(req, 'ws'); c.invite(req, { email: 'm@example.com', role: 'member', workspaceId: 'ws' }); c.setRole(req, 'm1', { role: 'dpo' }); c.moveMember(req, 'm1', { workspaceId: undefined }); c.remove(req, 'm1');
    expect(org.getAccountForUser).toHaveBeenCalledWith('admin-1');
    expect(org.createKey).toHaveBeenCalledWith('admin-1', 'ws', 'key', 'm1', 'or-key');
    expect(org.inviteMember).toHaveBeenCalledWith('admin-1', 'm@example.com', 'member', 'ws');
    expect(org.moveMember).toHaveBeenCalledWith('admin-1', 'm1', null);
  });
});
