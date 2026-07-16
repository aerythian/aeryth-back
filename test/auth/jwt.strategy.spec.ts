import { UnauthorizedException } from '@nestjs/common';
import { JwtStrategy } from '../../src/auth/jwt.strategy';
import { UserRole } from '../../src/entities/user.entity';

describe('JwtStrategy', () => {
  const payload = { userId: 'u1', employeeId: null, email: 'old@example.com', role: UserRole.USER, orgId: 'old-org', tokenVersion: 2 };
  it('uses freshly resolved database role and organization, not stale JWT claims', async () => {
    const users = { findById: jest.fn().mockResolvedValue({ id: 'u1', email: 'new@example.com', employeeId: 'e1', role: UserRole.ADMIN, orgId: 'new-org', tokenVersion: 2 }) };
    const strategy = new JwtStrategy({ get: jest.fn().mockReturnValue('secret') } as any, users as any);
    await expect(strategy.validate(payload)).resolves.toEqual({ userId: 'u1', employeeId: 'e1', email: 'new@example.com', role: UserRole.ADMIN, orgId: 'new-org' });
  });

  it('rejects missing users and revoked sessions', async () => {
    const config = { get: jest.fn().mockReturnValue('secret') } as any;
    const missing = new JwtStrategy(config, { findById: jest.fn().mockRejectedValue(new Error()) } as any);
    await expect(missing.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
    const revoked = new JwtStrategy(config, { findById: jest.fn().mockResolvedValue({ id: 'u1', tokenVersion: 3 }) } as any);
    await expect(revoked.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
