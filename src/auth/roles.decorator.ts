import { SetMetadata } from '@nestjs/common';
import { UserRole } from '../entities/user.entity';

export const ROLES_KEY = 'roles';

/**
 * Whitelist the roles allowed to call a route. Enforced by {@link RolesGuard}
 * (which must run after JwtAuthGuard so `req.user` is populated).
 *
 * @example
 *   @Roles(UserRole.ADMIN, UserRole.DPO)
 *   @Get('members') listMembers() { ... }
 */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

/** Roles that get full governance access. */
export const PRIVILEGED_ROLES: readonly UserRole[] = [UserRole.ADMIN, UserRole.DPO];

export const isPrivileged = (role: UserRole | undefined): boolean =>
  role === UserRole.ADMIN || role === UserRole.DPO;
