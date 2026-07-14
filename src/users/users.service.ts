import { Injectable, ConflictException, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { hash, compare } from 'bcrypt';
import { createHash } from 'crypto';
import { User, UserRole } from '../entities/user.entity';
import { Account } from '../entities/account.entity';
import { Member } from '../entities/member.entity';
import { Invitation } from '../entities/invitation.entity';
import { RegisterDto } from '../auth/dto/register.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private usersRepository: Repository<User>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /** Public registration creates a new organization whose first user is its administrator. */
  async create(dto: RegisterDto): Promise<User> {
    const existing = await this.usersRepository.findOne({ where: { email: dto.email } });
    if (existing) throw new ConflictException('Email already registered');

    const hashedPassword = await hash(dto.password, 10);
    const identifier = dto.organizationIdentifier.trim().toLowerCase();
    try {
      return await this.dataSource.transaction(async (manager) => {
        // Repeat checks inside the transaction; the unique indexes remain the final race-safe guard.
        const [duplicateUser, duplicateAccount] = await Promise.all([
          manager.findOne(User, { where: { email: dto.email } }),
          manager.findOne(Account, { where: { identifier } }),
        ]);
        if (duplicateUser) throw new ConflictException('Email already registered');
        if (duplicateAccount) throw new ConflictException('Organization identifier already registered');

        const account = await manager.save(
          Account,
          manager.create(Account, { name: dto.organizationName.trim(), identifier, plan: 'free' }),
        );
        const user = await manager.save(
          User,
          manager.create(User, {
            email: dto.email,
            password: hashedPassword,
            firstName: dto.firstName ?? null,
            lastName: dto.lastName ?? null,
            department: dto.department ?? null,
            position: dto.position ?? null,
            orgId: account.id,
            role: UserRole.ADMIN,
          }),
        );
        await manager.save(
          Member,
          manager.create(Member, {
            accountId: account.id,
            workspaceId: null,
            email: user.email,
            role: 'owner',
          }),
        );
        return user;
      });
    } catch (err) {
      // The database uniqueness constraints handle concurrent registrations too.
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictException('Email or organization identifier already registered');
      }
      throw err;
    }
  }

  /** Consume a one-time invite and attach the new user to the inviter's organization. */
  async acceptInvitation(dto: { token: string; email: string; password: string; firstName: string; lastName: string }): Promise<User> {
    const tokenHash = createHash('sha256').update(dto.token).digest('hex');
    const email = dto.email.trim().toLowerCase();
    const hashedPassword = await hash(dto.password, 10);
    try {
      return await this.dataSource.transaction(async (manager) => {
        const invitation = await manager.findOne(Invitation, { where: { tokenHash }, lock: { mode: 'pessimistic_write' } });
        if (!invitation || invitation.acceptedAt || invitation.expiresAt <= new Date() || invitation.email.toLowerCase() !== email) {
          throw new NotFoundException('Invitation is invalid or expired');
        }
        if (await manager.findOne(User, { where: { email } })) throw new ConflictException('Email already registered');
        const role = invitation.role === 'admin' ? UserRole.ADMIN : invitation.role === 'dpo' ? UserRole.DPO : UserRole.USER;
        const user = await manager.save(User, manager.create(User, {
          email, password: hashedPassword, firstName: dto.firstName.trim(), lastName: dto.lastName.trim(), orgId: invitation.accountId, role,
        }));
        await manager.save(Member, manager.create(Member, {
          accountId: invitation.accountId, workspaceId: invitation.workspaceId, email, role: invitation.role,
        }));
        invitation.acceptedAt = new Date();
        await manager.save(Invitation, invitation);
        return user;
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictException('Email already registered');
      throw err;
    }
  }

  async findById(id: string): Promise<User> {
    const user = await this.usersRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  /** Partial update (e.g. binding orgId on first account provisioning). */
  async update(id: string, patch: { orgId?: string | null; department?: string | null; position?: string | null }): Promise<void> {
    await this.usersRepository.update(id, patch);
  }

  async findByEmailWithPassword(email: string): Promise<(User & { password: string }) | null> {
    return this.usersRepository.findOne({
      where: { email },
      select: [
        'id',
        'email',
        'password',
        'firstName',
        'lastName',
        'employeeId',
        'orgId',
        'department',
        'position',
        'role',
        'tokenVersion',
        'createdAt',
        'updatedAt',
      ],
    }) as Promise<(User & { password: string }) | null>;
  }

  /** Invalidate all of a user's existing JWTs (logout-all / forced revoke). */
  async bumpTokenVersion(userId: string): Promise<void> {
    await this.usersRepository.increment({ id: userId }, 'tokenVersion', 1);
  }

  async validatePassword(plain: string, hashed: string): Promise<boolean> {
    return compare(plain, hashed);
  }

  async updateProfile(userId: string, dto: UpdateProfileDto): Promise<User> {
    const user = await this.findById(userId);

    if (dto.firstName !== undefined) user.firstName = dto.firstName;
    if (dto.lastName !== undefined) user.lastName = dto.lastName;
    if (dto.employeeId !== undefined && dto.employeeId !== user.employeeId) {
      const existing = await this.usersRepository.findOne({ where: { employeeId: dto.employeeId } });
      if (existing && existing.id !== user.id) throw new ConflictException('Employee ID already registered');
      user.employeeId = dto.employeeId || null;
    }
    if (dto.department !== undefined) user.department = dto.department;
    if (dto.position !== undefined) user.position = dto.position;
    if (dto.metadata !== undefined) user.metadata = { ...user.metadata, ...dto.metadata };

    return this.usersRepository.save(user);
  }
}
