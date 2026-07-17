import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { UserRole } from '../entities/user.entity';
import { ROLES_KEY } from './roles.decorator';

/**
 * Enforces the @Roles(...) whitelist on a route. Routes without @Roles are left
 * open (any authenticated caller). Must be listed AFTER JwtAuthGuard in
 * @UseGuards so that req.user is already populated.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const allowed = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!allowed || allowed.length === 0) return true; // no whitelist → open to any authenticated user

    const req = ctx.switchToHttp().getRequest<Request & { user?: { role?: UserRole } }>();
    const role = req.user?.role;
    if (role && allowed.includes(role)) return true;
    throw new ForbiddenException('Insufficient role');
  }
}
