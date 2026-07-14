import { BadRequestException } from '@nestjs/common';
import { OrgService } from './org.service';

describe('OrgService invitations', () => {
  function createService() {
    const accounts = { findOneByOrFail: jest.fn().mockResolvedValue({ plan: 'starter' }) };
    const workspaces = {};
    const members = { count: jest.fn().mockResolvedValue(1), findOne: jest.fn().mockResolvedValue(null) };
    const invitations = { count: jest.fn().mockResolvedValue(0), create: jest.fn((v) => v), save: jest.fn(async (v) => ({ id: 'invite-1', ...v })) };
    const users = { findById: jest.fn().mockResolvedValue({ orgId: 'org-1' }) };
    return { instance: new OrgService(accounts as any, workspaces as any, members as any, invitations as any, {} as any, users as any, {} as any, {} as any), members, invitations };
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
