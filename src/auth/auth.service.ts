import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { AcceptInvitationDto } from './dto/accept-invitation.dto';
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
    const { password: _pw, ...safeUser } = user;
    return { user: safeUser, token };
  }

  async acceptInvitation(dto: AcceptInvitationDto) {
    const user = await this.usersService.acceptInvitation(dto);
    const token = this.generateToken(user);
    const { password: _pw, ...safeUser } = user;
    return { user: safeUser, token };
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

  /** Revoke every active session for the user (bump tokenVersion). Called on logout. */
  async logout(userId: string): Promise<void> {
    await this.usersService.bumpTokenVersion(userId);
  }

  /**
   * Identité signée dans le JWT (non falsifiable). Seuls `userId` et
   * `tokenVersion` font autorité — le reste (role, orgId) est re-résolu depuis
   * la DB à chaque requête (cf. JwtStrategy) pour éviter les claims périmés.
   */
  private generateToken(user: User): string {
    return this.jwtService.sign({
      userId: user.id,
      employeeId: user.employeeId ?? null,
      email: user.email,
      role: user.role,
      orgId: user.orgId ?? null,
      tokenVersion: user.tokenVersion ?? 0,
    });
  }
}
