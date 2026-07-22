import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { OrgService } from '../../src/org/org.service';

describe('OrgService invitations', () => {
  function createService() {
    const accounts = { findOneByOrFail: jest.fn().mockResolvedValue({ plan: 'starter' }) };
    const workspaces = {};
    const members = { count: jest.fn().mockResolvedValue(1), findOne: jest.fn().mockResolvedValue(null) };
    const invitations = { count: jest.fn().mockResolvedValue(0), create: jest.fn((v) => v), save: jest.fn(async (v) => ({ id: 'invite-1', ...v })) };
    const users = { findById: jest.fn().mockResolvedValue({ orgId: 'org-1' }) };
    return { instance: new OrgService(accounts as any, workspaces as any, members as any, invitations as any, {} as any, users as any, {} as any), members, invitations };
  }

  it('creates a hashed, expiring token and no active member before acceptance', async () => {
    const { instance, invitations, members } = createService();
    const result = await instance.inviteMember('admin-1', 'User@Example.com', 'member');

    expect(result.acceptanceToken).toHaveLength(43);
    expect(invitations.save).toHaveBeenCalledWith(expect.objectContaining({ email: 'user@example.com', acceptedAt: null, tokenHash: expect.not.stringContaining(result.acceptanceToken) }));
    expect(members.findOne).toHaveBeenCalled();
  });

  it('counts pending invitations against the plan seat quota', async () => {
    const { instance, members, invitations } = createService();
    members.count.mockResolvedValue(25);
    invitations.count.mockResolvedValue(0);
    await expect(instance.inviteMember('admin-1', 'new@example.com', 'member')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('OrgService tenant boundaries', () => {
  function setup() {
    const accounts = { findOneByOrFail: jest.fn(), update: jest.fn(), findOne: jest.fn() };
    const workspaces = { findOne: jest.fn(), create: jest.fn((v) => v), save: jest.fn(), delete: jest.fn() };
    const members = { findOne: jest.fn(), delete: jest.fn(), count: jest.fn() };
    const users = { findById: jest.fn().mockResolvedValue({ orgId: 'org-1' }) };
    return { service: new OrgService(accounts as any, workspaces as any, members as any, {} as any, {} as any, users as any, {} as any), accounts, workspaces, members };
  }
  it('rejects cross-organization and missing workspaces before mutation', async () => {
    const { service, workspaces } = setup();
    workspaces.findOne.mockResolvedValue({ id: 'ws', accountId: 'org-2' });
    await expect(service.getWorkspace('u1', 'ws')).rejects.toBeInstanceOf(ForbiddenException);
    workspaces.findOne.mockResolvedValue(null); await expect(service.getWorkspace('u1', 'missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.createWorkspace('u1', '  ')).rejects.toBeInstanceOf(BadRequestException);
  });
  it('validates plan and protects owners from member removal', async () => {
    const { service, members } = setup();
    await expect(service.setPlan('u1', 'invalid')).rejects.toBeInstanceOf(BadRequestException);
    members.findOne.mockResolvedValue({ id: 'm1', accountId: 'org-1', role: 'owner' });
    await expect(service.removeMember('u1', 'm1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates account ownership once and derives quotas/keys/workspace status from the correct account', async () => {
    const accounts: any = { findOne: jest.fn(), create: jest.fn((v) => v), save: jest.fn().mockResolvedValue({ id: 'org-new', plan: 'free' }), findOneByOrFail: jest.fn().mockResolvedValue({ id: 'org-1', plan: 'starter' }) };
    const workspaces: any = { find: jest.fn().mockResolvedValue([{ id: 'ws-1', accountId: 'org-1' }, { id: 'ws-2', accountId: 'org-1' }]) };
    const members: any = { create: jest.fn((v) => v), save: jest.fn().mockResolvedValue(undefined), manager: { query: jest.fn().mockResolvedValue([{ wsid: 'ws-2', cnt: '3' }]) } };
    const keys: any = { createQueryBuilder: jest.fn().mockReturnValue({ select: jest.fn().mockReturnThis(), addSelect: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), groupBy: jest.fn().mockReturnThis(), getRawMany: jest.fn().mockResolvedValue([{ wsid: 'ws-1', cnt: '2' }]) }) };
    const users: any = { findById: jest.fn().mockResolvedValue({ id: 'u1', orgId: null, email: 'u@example.com' }), update: jest.fn() };
    const service = new OrgService(accounts, workspaces, members, {} as any, keys, users, {} as any);
    await expect(service.ensureAccount('u1', 'u@example.com', 'User')).resolves.toMatchObject({ id: 'org-new' });
    await expect(service.getAccountForUser('u1')).resolves.toMatchObject({ quota: expect.objectContaining({ quotaUsers: 25 }) });
    await expect(service.listWorkspaces('u1')).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ id: 'ws-1', keyCount: 2, status: 'waiting' }), expect.objectContaining({ id: 'ws-2', eventCount: 3, status: 'connected' })]));
    // Workspace usage is counted on the event itself. Going back through `members`, a
    // machine key or an unattached member wrongly left the workspace on "waiting".
    const [sql, params] = members.manager.query.mock.calls.at(-1);
    expect(sql).toMatch(/FROM\s+"?usage_events"?/i);
    expect(sql).toMatch(/e\."workspaceId"/);
    expect(sql).not.toMatch(/JOIN\s+"?members"?/i);
    // Always scoped to the caller's account, never a global read.
    expect(sql).toMatch(/e\."orgId"\s*=\s*\$1/);
    expect(params).toHaveLength(1);
  });

  it('creates/revokes/binds keys only in the caller organization', async () => {
    const accounts: any = {};
    const workspace = { id: 'ws-1', accountId: 'org-1', name: 'Team' };
    const workspaces: any = { findOne: jest.fn().mockResolvedValue(workspace) };
    const members: any = { findOne: jest.fn().mockResolvedValue({ id: 'm1', accountId: 'org-1', workspaceId: null }) };
    const keys: any = { create: jest.fn((v) => v), save: jest.fn().mockResolvedValue({ id: 'k1' }), findOne: jest.fn().mockResolvedValue({ id: 'k1', accountId: 'org-1', memberId: 'm1', revokedAt: null }), update: jest.fn() };
    const devices = { upsertKey: jest.fn(), upsert: jest.fn() };
    const users = { findById: jest.fn().mockResolvedValue({ orgId: 'org-1' }) };
    const service = new OrgService(accounts, workspaces, members, {} as any, keys, users as any, devices as any);

    const minted = await service.createKey('u1', 'ws-1', 'Laptop', 'm1');

    // The secret is generated here, never supplied: it authenticates ingestion and nothing
    // else, so it must not be a provider key the caller happens to own.
    expect(minted.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(keys.create).toHaveBeenCalledWith(expect.objectContaining({ secretHash: expect.stringMatching(/^[a-f0-9]{64}$/) }));
    // The token is the whole install: it carries the per-key ingestion URL and the secret.
    expect(minted.setupToken).toMatch(/^aeryth_/);
    expect(JSON.parse(Buffer.from(minted.setupToken.slice('aeryth_'.length), 'base64url').toString())).toEqual({
      url: expect.stringContaining('/api/v1/w/ws-1/k1/events'),
      secret: minted.secret,
    });
    expect(minted.setupCommand).toContain('aeryth setup');

    await expect(service.revokeKey('u1', 'k1')).resolves.toEqual({ ok: true });
    await expect(service.bindKeyToIp('real-key', '10.0.0.1')).resolves.toEqual({ ok: true, ip: '10.0.0.1', attributedTo: 'm1' });
    expect(devices.upsert).toHaveBeenCalledWith('10.0.0.1', 'm1', undefined, 'org-1');
  });

  it('refuses invalid roles and cross-account members before role/move changes', async () => {
    const { service, members } = setup();
    await expect(service.setMemberRole('u1', 'm1', 'owner')).rejects.toBeInstanceOf(BadRequestException);
    members.findOne.mockResolvedValue({ id: 'm1', accountId: 'other', role: 'member' });
    await expect(service.moveMember('u1', 'm1', null)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('OrgService workspace, key, and member lifecycle', () => {
  function lifecycle() {
    const accounts: any = { findOneByOrFail: jest.fn().mockResolvedValue({ id: 'org-1', plan: 'business' }), update: jest.fn() };
    const workspaces: any = { findOne: jest.fn().mockResolvedValue({ id: 'ws-1', accountId: 'org-1', name: 'Platform' }), create: jest.fn((v) => v), save: jest.fn().mockResolvedValue({ id: 'ws-new', accountId: 'org-1', name: 'New' }), delete: jest.fn(), find: jest.fn().mockResolvedValue([]) };
    const members: any = { findOne: jest.fn().mockResolvedValue({ id: 'm1', accountId: 'org-1', workspaceId: null, role: 'member' }), findOneByOrFail: jest.fn().mockResolvedValue({ id: 'm1', role: 'admin' }), update: jest.fn(), delete: jest.fn(), find: jest.fn().mockResolvedValue([{ id: 'm1' }]), count: jest.fn().mockResolvedValue(0), manager: { query: jest.fn().mockResolvedValue([]) } };
    const keys: any = { find: jest.fn().mockResolvedValue([{ id: 'k1' }]), findOne: jest.fn(), create: jest.fn((v) => v), save: jest.fn().mockResolvedValue({ id: 'k2' }), update: jest.fn(), delete: jest.fn() };
    const users: any = { findById: jest.fn().mockResolvedValue({ id: 'u1', orgId: 'org-1' }) };
    const devices: any = { upsert: jest.fn(), upsertKey: jest.fn() };
    return { service: new OrgService(accounts, workspaces, members, { count: jest.fn() } as any, keys, users, devices), accounts, workspaces, members, keys, devices };
  }

  it('creates, lists, and cascades deletion of a workspace within its organization', async () => {
    const { service, workspaces, members, keys } = lifecycle();
    await expect(service.createWorkspace('u1', ' New ')).resolves.toMatchObject({ id: 'ws-new' });
    await expect(service.listKeys('u1', 'ws-1')).resolves.toEqual([{ id: 'k1' }]);
    await expect(service.listWorkspaceMembers('u1', 'ws-1')).resolves.toEqual([{ id: 'm1' }]);
    await expect(service.deleteWorkspace('u1', 'ws-1')).resolves.toEqual({ ok: true });
    expect(workspaces.create).toHaveBeenCalledWith({ accountId: 'org-1', name: 'New' });
    expect(members.delete).toHaveBeenCalledWith({ workspaceId: 'ws-1' });
    expect(keys.delete).toHaveBeenCalledWith({ workspaceId: 'ws-1' });
  });

  it('provisions and revokes only owned keys, then binds an active key to an IP', async () => {
    const { service, keys, devices } = lifecycle();
    // A machine key (no member): the ingestion URL is still the workspace's own, and the
    // secret is minted here rather than taken from a provider.
    await expect(service.createKey('u1', 'ws-1', '', null)).resolves.toMatchObject({
      ingestUrl: 'http://localhost:3000/api/v1/w/ws-1/k2/events',
      secret: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    });
    keys.findOne.mockResolvedValueOnce({ id: 'k1', accountId: 'org-1' });
    await expect(service.revokeKey('u1', 'k1')).resolves.toEqual({ ok: true });
    keys.findOne.mockResolvedValueOnce({ id: 'k1', accountId: 'org-1', memberId: 'm1', revokedAt: null });
    await expect(service.bindKeyToIp(' secret ', '127.0.0.1')).resolves.toEqual({ ok: true, ip: '127.0.0.1', attributedTo: 'm1' });
    expect(devices.upsert).toHaveBeenCalledWith('127.0.0.1', 'm1', undefined, 'org-1');
  });

  it('rejects cross-account keys, invalid binding input, and invalid member operations', async () => {
    const { service, keys, members, workspaces } = lifecycle();
    keys.findOne.mockResolvedValueOnce({ id: 'k1', accountId: 'other' });
    await expect(service.revokeKey('u1', 'k1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.bindKeyToIp('', '127.0.0.1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setMemberRole('u1', 'm1', 'owner')).rejects.toBeInstanceOf(BadRequestException);
    workspaces.findOne.mockResolvedValue({ id: 'ws-other', accountId: 'other' });
    await expect(service.moveMember('u1', 'm1', 'ws-other')).rejects.toBeInstanceOf(ForbiddenException);
    members.findOne.mockResolvedValue({ id: 'owner', accountId: 'org-1', role: 'owner' });
    await expect(service.removeMember('u1', 'owner')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('updates valid plans and members, while supporting unassigned workspace moves', async () => {
    const { service, accounts, members } = lifecycle();
    accounts.findOneByOrFail.mockResolvedValue({ id: 'org-1', plan: 'enterprise' });
    members.findOneByOrFail.mockResolvedValueOnce({ id: 'm1', role: 'dpo', accountId: 'org-1', workspaceId: null }).mockResolvedValueOnce({ id: 'm1', role: 'member', accountId: 'org-1', workspaceId: null });
    await expect(service.setPlan('u1', 'enterprise')).resolves.toMatchObject({ plan: 'enterprise' });
    await expect(service.setMemberRole('u1', 'm1', 'dpo')).resolves.toMatchObject({ role: 'dpo' });
    await expect(service.moveMember('u1', 'm1', null)).resolves.toMatchObject({ workspaceId: null });
    await expect(service.removeMember('u1', 'm1')).resolves.toEqual({ ok: true });
    expect(accounts.update).toHaveBeenCalledWith('org-1', { plan: 'enterprise' });
    expect(members.update).toHaveBeenCalledWith('m1', { role: 'dpo' });
  });

  it('fails closed for unknown/revoked bindings and invalid key provisioning members', async () => {
    const { service, keys, members } = lifecycle();
    keys.findOne.mockResolvedValueOnce(null);
    await expect(service.bindKeyToIp('secret', '127.0.0.1')).rejects.toBeInstanceOf(NotFoundException);
    keys.findOne.mockResolvedValueOnce({ accountId: 'org-1', revokedAt: new Date() });
    await expect(service.bindKeyToIp('secret', '127.0.0.1')).rejects.toBeInstanceOf(NotFoundException);
    members.findOne.mockResolvedValueOnce(null);
    await expect(service.createKey('u1', 'ws-1', 'Laptop', 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });
});
