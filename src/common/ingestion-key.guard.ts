import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHash } from 'crypto';
import type { Request } from 'express';
import { IngestionKey } from '../entities/ingestion-key.entity';

/** Request whose ingestion key has been resolved by the guard. */
export interface IngestionKeyRequest extends Request {
  ingestionKey: IngestionKey;
}

/**
 * Authenticates self-serve ingestion per KEY (contract `/v1/w/{ws}/{key}/events`).
 * The secret arrives as a Bearer token; the key is resolved by its id, then checked
 * against the workspace, its revocation state and the secret hash, before being
 * attached to the request.
 * Distinct from the shared-token `IngestTokenGuard` (legacy proxy channel).
 */
@Injectable()
export class IngestionKeyGuard implements CanActivate {
  constructor(
    @InjectRepository(IngestionKey)
    private readonly keys: Repository<IngestionKey>,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<IngestionKeyRequest>();
    const { workspaceId, keyId } = req.params as { workspaceId?: string; keyId?: string };
    const auth = req.headers.authorization ?? '';
    const secret = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length).trim() : '';

    if (!workspaceId || !keyId || !secret) {
      throw new UnauthorizedException('missing ingestion credentials');
    }

    const key = await this.lookup(keyId);
    const hash = createHash('sha256').update(secret).digest('hex');
    if (!key || key.workspaceId !== workspaceId || key.revokedAt || key.secretHash !== hash) {
      throw new UnauthorizedException('invalid ingestion key');
    }

    req.ingestionKey = key;
    return true;
  }

  /** Tolerant lookup: a malformed keyId (invalid uuid) must yield a 401, not a 500. */
  private async lookup(keyId: string): Promise<IngestionKey | null> {
    try {
      return await this.keys.findOne({ where: { id: keyId } });
    } catch {
      return null;
    }
  }
}
