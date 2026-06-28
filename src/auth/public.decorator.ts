import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Marks a route as not requiring authentication — bypasses the global
 * JwtAuthGuard. Use for login/register and shared-token (ingest) routes.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
