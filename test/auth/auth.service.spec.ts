import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from '../../src/auth/auth.service';
import { UserRole } from '../../src/entities/user.entity';

describe('AuthService', () => {
  const user = { id: 'u1', email: 'user@example.com', password: 'hash', employeeId: null, role: UserRole.ADMIN, orgId: 'org-1', tokenVersion: 2 };
  it('never returns password hashes and signs only current identity fields', async () => {
    const users = { create: jest.fn().mockResolvedValue(user), acceptInvitation: jest.fn().mockResolvedValue(user) };
    const jwt = { sign: jest.fn().mockReturnValue('jwt') };
    const service = new AuthService(users as any, jwt as any);
    const registration = await service.register({} as any);
    const invitation = await service.acceptInvitation({} as any);
    expect(registration.user).not.toHaveProperty('password');
    expect(invitation.user).not.toHaveProperty('password');
    expect(jwt.sign).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', orgId: 'org-1', tokenVersion: 2 }));
  });

  it('rejects invalid credentials and delegates profile/logout requests', async () => {
    const users = { findByEmailWithPassword: jest.fn().mockResolvedValue(null), findById: jest.fn().mockResolvedValue(user), bumpTokenVersion: jest.fn(), validatePassword: jest.fn() };
    const service = new AuthService(users as any, { sign: jest.fn() } as any);
    await expect(service.login({ email: user.email, password: 'bad' } as any)).rejects.toBeInstanceOf(UnauthorizedException);
    users.findByEmailWithPassword.mockResolvedValue(user); users.validatePassword.mockResolvedValue(false);
    await expect(service.login({ email: user.email, password: 'bad' } as any)).rejects.toBeInstanceOf(UnauthorizedException);
    await service.logout('u1'); await expect(service.getUser('u1')).resolves.toBe(user);
    expect(users.bumpTokenVersion).toHaveBeenCalledWith('u1');
  });
});
