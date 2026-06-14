import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { UserRole } from '../entities/user.entity';
import { UsersService } from '../users/users.service';

interface JwtPayload {
  userId: string;
  employeeId: string | null;
  email: string;
  role: UserRole;
  orgId: string | null;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private configService: ConfigService,
    private readonly users: UsersService,
  ) {
    const jwtSecret = configService.get<string>('JWT_SECRET');
    if (!jwtSecret) throw new Error('JWT_SECRET must be set');

    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (req: Request) => (req?.cookies?.['auth-token'] as string) ?? null,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: jwtSecret,
    });
  }

  async validate(payload: JwtPayload) {
    // L'orgId du token est figé à l'inscription (souvent null car le compte est
    // provisionné après). On le re-résout depuis la DB pour un cloisonnement fiable.
    let orgId = payload.orgId ?? null;
    if (!orgId) {
      const user = await this.users.findById(payload.userId).catch(() => null);
      orgId = user?.orgId ?? null;
    }
    return {
      userId: payload.userId,
      employeeId: payload.employeeId ?? null,
      email: payload.email,
      role: payload.role,
      orgId,
    };
  }
}
