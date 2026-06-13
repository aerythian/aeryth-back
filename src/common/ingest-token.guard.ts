import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';

/**
 * Protège le canal d'ingestion proxy -> backend (Bearer token partagé).
 * Distinct de l'auth utilisateur du dashboard (JwtAuthGuard).
 */
@Injectable()
export class IngestTokenGuard implements CanActivate {
  private readonly token = process.env.INGEST_TOKEN ?? 'dev-ingest-token';

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    const auth = req.headers.authorization ?? '';
    if (auth !== `Bearer ${this.token}`) throw new UnauthorizedException('invalid ingest token');
    return true;
  }
}
