import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { User } from '../entities/user.entity';

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService
  ) {}

  async register(dto: RegisterDto) {
    const user = await this.usersService.create(dto);
    const token = this.generateToken(user);
    return { user, token };
  }

  async login(dto: LoginDto) {
    const user = await this.usersService.findByEmailWithPassword(dto.email);
    if (!user) throw new UnauthorizedException('Invalid credentials');

    const valid = await this.usersService.validatePassword(dto.password, user.password);
    if (!valid) throw new UnauthorizedException('Invalid credentials');

    const token = this.generateToken(user);
    const { password: _pw, ...safeUser } = user;
    return { user: safeUser, token };
  }

  async getUser(userId: string) {
    return this.usersService.findById(userId);
  }

  /** Identité signée dans le JWT (non falsifiable) — sert au provisioning self-service. */
  private generateToken(user: User): string {
    return this.jwtService.sign({
      userId: user.id,
      employeeId: user.employeeId ?? null,
      email: user.email,
      role: user.role,
      orgId: user.orgId ?? null,
    });
  }
}
