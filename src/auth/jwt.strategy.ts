import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException } from '@nestjs/common';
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
  tokenVersion?: number;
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
    // Le token ne fait autorité que sur l'identité. On re-résout tout le reste
    // (role, orgId, …) depuis la DB à chaque requête : une rétrogradation ou un
    // changement d'org prend effet immédiatement, pas au bout de 7 jours.
    const user = await this.users.findById(payload.userId).catch(() => null);
    if (!user) throw new UnauthorizedException();

    // Révocation : un logout / changement de mot de passe bump le tokenVersion,
    // ce qui invalide instantanément tous les JWT émis précédemment.
    if ((user.tokenVersion ?? 0) !== (payload.tokenVersion ?? 0)) {
      throw new UnauthorizedException('token revoked');
    }

    return {
      userId: user.id,
      employeeId: user.employeeId ?? null,
      email: user.email,
      role: user.role,
      orgId: user.orgId ?? null,
    };
  }
}
