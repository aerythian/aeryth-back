import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';
import type { Request } from 'express';

/**
 * Protège le canal d'ingestion proxy -> backend (Bearer token partagé).
 * Distinct de l'auth utilisateur du dashboard (JwtAuthGuard).
 *
 * Fail-closed : INGEST_TOKEN DOIT être défini (comme JWT_SECRET) — pas de
 * fallback de dev, sinon une prod mal configurée laisserait l'ingestion ouverte
 * (n'importe qui pourrait injecter des events attribués aux employés).
 */
@Injectable()
export class IngestTokenGuard implements CanActivate {
  private readonly expected: Buffer;

  constructor() {
    const token = process.env.INGEST_TOKEN;
    if (!token) throw new Error('INGEST_TOKEN must be set');
    // Pré-hash de l'en-tête attendu → comparaison à longueur constante.
    this.expected = createHash('sha256').update(`Bearer ${token}`).digest();
  }

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    const auth = req.headers.authorization ?? '';
    const got = createHash('sha256').update(auth).digest();
    // timingSafeEqual exige des buffers de même longueur (toujours 32o ici).
    if (!timingSafeEqual(got, this.expected)) throw new UnauthorizedException('invalid ingest token');
    return true;
  }
}
