import { Injectable, ConflictException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { hash, compare } from 'bcrypt';
import { User } from '../entities/user.entity';
import { RegisterDto } from '../auth/dto/register.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private usersRepository: Repository<User>
  ) {}

  async create(dto: RegisterDto): Promise<User> {
    const existing = await this.usersRepository.findOne({ where: { email: dto.email } });
    if (existing) throw new ConflictException('Email already registered');

    const hashedPassword = await hash(dto.password, 10);
    const user = this.usersRepository.create({
      email: dto.email,
      password: hashedPassword,
      firstName: dto.firstName ?? null,
      lastName: dto.lastName ?? null,
      department: dto.department ?? null,
      position: dto.position ?? null,
    });
    return this.usersRepository.save(user);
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
    if (dto.department !== undefined) user.department = dto.department;
    if (dto.position !== undefined) user.position = dto.position;
    if (dto.metadata !== undefined) user.metadata = { ...user.metadata, ...dto.metadata };

    return this.usersRepository.save(user);
  }
}
