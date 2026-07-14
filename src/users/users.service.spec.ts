import { NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { UsersService } from './users.service';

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
