import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { UserRole } from '../entities/user.entity';

/**
 * Restreint une route aux rôles privilégiés (admin / DPO). À combiner APRÈS JwtAuthGuard
 * (qui peuple req.user). Même logique que le gate de l'assistant: ce sont ces rôles qui
 * pilotent la gouvernance.
 */
@Injectable()
export class PrivilegedGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request & { user?: { role?: UserRole } }>();
    const role = req.user?.role;
    if (role === UserRole.ADMIN || role === UserRole.DPO) return true;
    throw new ForbiddenException('Réservé aux rôles admin/DPO');
  }
}
