import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHash } from 'crypto';
import type { Request } from 'express';
import { IngestionKey } from '../entities/ingestion-key.entity';

/** Requête dont la clé d'ingestion a été résolue par le guard. */
export interface IngestionKeyRequest extends Request {
  ingestionKey: IngestionKey;
}

/**
 * Authentifie l'ingestion self-serve par CLÉ (contrat `/v1/w/{ws}/{key}/events`).
 * Le secret arrive en Bearer ; on résout la clé par son id, on vérifie le workspace,
 * la non-révocation et le hash du secret, puis on attache la clé résolue à la requête.
 * Distinct du token partagé `IngestTokenGuard` (canal du vieux proxy).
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
      throw new UnauthorizedException("identifiants d'ingestion manquants");
    }

    const key = await this.lookup(keyId);
    const hash = createHash('sha256').update(secret).digest('hex');
    if (!key || key.workspaceId !== workspaceId || key.revokedAt || key.secretHash !== hash) {
      throw new UnauthorizedException("clé d'ingestion invalide");
    }

    req.ingestionKey = key;
    return true;
  }

  /** Lookup tolérant : un keyId mal formé (uuid invalide) doit donner 401, pas 500. */
  private async lookup(keyId: string): Promise<IngestionKey | null> {
    try {
      return await this.keys.findOne({ where: { id: keyId } });
    } catch {
      return null;
    }
  }
}
