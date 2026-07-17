import { ConflictException, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { UsersService } from '../../src/users/users.service';

describe('UsersService.acceptInvitation', () => {
  const dto = { token: 'invite-secret', email: 'member@example.com', password: 'password-123', firstName: 'Member', lastName: 'One' };

  function createService(invitation: Record<string, unknown> | null) {
    const manager = {
      findOne: jest.fn().mockImplementation((entity: unknown) => {
        if ((entity as { name?: string }).name === 'Invitation') return invitation;
        return null;
      }),
      create: jest.fn((_entity, value) => value),
      save: jest.fn(async (_entity, value) => ({ id: 'user-1', ...value })),
    };
    const dataSource = { transaction: jest.fn((cb) => cb(manager)) };
    return { service: new UsersService({} as any, dataSource as any), manager };
  }

  it('consumes a valid invite into the existing organization and maps its role', async () => {
    const invite = {
      accountId: 'org-1', workspaceId: 'workspace-1', email: dto.email, role: 'dpo',
      tokenHash: createHash('sha256').update(dto.token).digest('hex'), expiresAt: new Date(Date.now() + 60_000), acceptedAt: null,
    };
    const { service, manager } = createService(invite);

    await expect(service.acceptInvitation(dto)).resolves.toMatchObject({ orgId: 'org-1', role: 'dpo' });
    expect(manager.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ accountId: 'org-1', workspaceId: 'workspace-1', role: 'dpo' }));
    expect(invite.acceptedAt).toBeInstanceOf(Date);
  });

  it('rejects expired invitations before creating a user', async () => {
    const invite = { accountId: 'org-1', email: dto.email, tokenHash: createHash('sha256').update(dto.token).digest('hex'), expiresAt: new Date(Date.now() - 1), acceptedAt: null };
    const { service, manager } = createService(invite);

    await expect(service.acceptInvitation(dto)).rejects.toBeInstanceOf(NotFoundException);
    expect(manager.save).not.toHaveBeenCalled();
  });
});

describe('UsersService existing profile behavior', () => {
  it('rejects missing users, supports token invalidation, and merges profile metadata', async () => {
    const repository = { findOne: jest.fn(), increment: jest.fn(), save: jest.fn(async (v) => v), update: jest.fn() };
    const service = new UsersService(repository as any, {} as any);
    repository.findOne.mockResolvedValueOnce(null);
    await expect(service.findById('missing')).rejects.toBeInstanceOf(NotFoundException);
    const user: any = { id: 'u1', employeeId: 'old', metadata: { team: 'engineering' } };
    repository.findOne.mockResolvedValueOnce(user).mockResolvedValueOnce(null);
    await expect(service.updateProfile('u1', { employeeId: '', department: 'platform', metadata: { title: 'dev' } } as any)).resolves.toMatchObject({ employeeId: null, department: 'platform', metadata: { team: 'engineering', title: 'dev' } });
    await service.bumpTokenVersion('u1'); await service.update('u1', { orgId: 'org-1' });
    expect(repository.increment).toHaveBeenCalledWith({ id: 'u1' }, 'tokenVersion', 1); expect(repository.update).toHaveBeenCalledWith('u1', { orgId: 'org-1' });
  });

  it('rejects employee-id collisions during profile updates', async () => {
    const repository = { findOne: jest.fn().mockResolvedValueOnce({ id: 'u1', employeeId: null, metadata: null }).mockResolvedValueOnce({ id: 'u2' }), save: jest.fn() };
    const service = new UsersService(repository as any, {} as any);
    await expect(service.updateProfile('u1', { employeeId: 'duplicate' } as any)).rejects.toBeInstanceOf(ConflictException);
  });

  it('creates the initial organization owner atomically and normalizes its identifier', async () => {
    const repository = { findOne: jest.fn().mockResolvedValue(null) };
    let account: any;
    const manager = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((_entity, value) => value),
      save: jest.fn(async (entity, value) => {
        if ((entity as { name: string }).name === 'Account') return (account = { id: 'org-1', ...value });
        if ((entity as { name: string }).name === 'User') return { id: 'u1', ...value };
        return value;
      }),
    };
    const dataSource = { transaction: jest.fn((callback) => callback(manager)) };
    const service = new UsersService(repository as any, dataSource as any);
    await expect(service.create({ email: 'admin@example.com', password: 'password-123', organizationName: ' Acme ', organizationIdentifier: ' ACME-UK ', firstName: 'Admin' } as any)).resolves.toMatchObject({ orgId: 'org-1', role: 'admin' });
    expect(account).toMatchObject({ name: 'Acme', identifier: 'acme-uk', plan: 'free' });
    expect(manager.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ accountId: 'org-1', role: 'owner' }));
  });

  it('rejects public registration conflicts before and inside the transaction', async () => {
    const service = new UsersService({ findOne: jest.fn().mockResolvedValue({ id: 'existing' }) } as any, {} as any);
    await expect(service.create({ email: 'taken@example.com', password: 'password-123', organizationName: 'Acme', organizationIdentifier: 'acme' } as any)).rejects.toBeInstanceOf(ConflictException);
    const manager = { findOne: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'org-1' }) };
    const inside = new UsersService({ findOne: jest.fn().mockResolvedValue(null) } as any, { transaction: jest.fn((callback) => callback(manager)) } as any);
    await expect(inside.create({ email: 'new@example.com', password: 'password-123', organizationName: 'Acme', organizationIdentifier: 'acme' } as any)).rejects.toBeInstanceOf(ConflictException);
  });

  it('converts database uniqueness races during registration into a conflict response', async () => {
    const dataSource = { transaction: jest.fn().mockRejectedValue({ code: '23505' }) };
    const service = new UsersService({ findOne: jest.fn().mockResolvedValue(null) } as any, dataSource as any);
    await expect(service.create({ email: 'new@example.com', password: 'password-123', organizationName: 'Acme', organizationIdentifier: 'acme' } as any)).rejects.toBeInstanceOf(ConflictException);
  });

  it('maps member invitation roles and database duplicate races safely', async () => {
    const invitationDto = { token: 'member-invite', email: 'member@example.com', password: 'password-123', firstName: 'Member', lastName: 'One' };
    const invite = { accountId: 'org-1', workspaceId: null, email: invitationDto.email, role: 'member', tokenHash: createHash('sha256').update(invitationDto.token).digest('hex'), expiresAt: new Date(Date.now() + 60_000), acceptedAt: null };
    const manager = { findOne: jest.fn().mockImplementation((entity: { name?: string }) => entity.name === 'Invitation' ? invite : null), create: jest.fn((_entity, value) => value), save: jest.fn(async (_entity, value) => ({ id: 'user-1', ...value })) };
    const service = new UsersService({} as any, { transaction: jest.fn((callback) => callback(manager)) } as any);
    await expect(service.acceptInvitation(invitationDto)).resolves.toMatchObject({ role: 'user', orgId: 'org-1' });
    const duplicate = new UsersService({} as any, { transaction: jest.fn().mockRejectedValue({ code: '23505' }) } as any);
    await expect(duplicate.acceptInvitation(invitationDto)).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('UsersService profile field handling', () => {
  it('updates all editable fields and preserves existing metadata', async () => {
    const user: any = { id: 'u1', employeeId: 'e1', firstName: null, lastName: null, department: null, position: null, metadata: { existing: true } };
    const repository = { findOne: jest.fn().mockResolvedValue(user), save: jest.fn(async (v) => v), update: jest.fn(), increment: jest.fn() };
    const service = new UsersService(repository as any, {} as any);
    await expect(service.updateProfile('u1', { firstName: 'Ada', lastName: 'Lovelace', department: 'Engineering', position: 'Lead', metadata: { timezone: 'UTC' } } as any)).resolves.toMatchObject({ firstName: 'Ada', lastName: 'Lovelace', department: 'Engineering', position: 'Lead', metadata: { existing: true, timezone: 'UTC' } });
  });
});
