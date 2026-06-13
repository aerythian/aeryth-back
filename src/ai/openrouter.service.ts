import {
  Injectable,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface CreatedKey {
  /** Le secret utilisable — renvoyé une seule fois par OpenRouter. */
  key: string;
  /** Handle permanent de gestion (data.hash) pour get/update/delete. */
  hash: string;
}

/**
 * Wrapper minimal sur la Provisioning API d'OpenRouter.
 * Auth = clé de provisioning (management key), JAMAIS exposée au client.
 * Doc: https://openrouter.ai/docs/api/api-reference/api-keys/create-keys
 */
@Injectable()
export class OpenRouterService {
  private readonly logger = new Logger(OpenRouterService.name);
  private readonly baseUrl: string;

  constructor(private readonly config: ConfigService) {
    this.baseUrl = this.config
      .get<string>('OPENROUTER_BASE_URL', 'https://openrouter.ai/api/v1')
      .replace(/\/$/, '');
  }

  private provisioningKey(): string {
    const key = this.config.get<string>('OPENROUTER_PROVISIONING_KEY');
    if (!key) {
      throw new ServiceUnavailableException(
        'OPENROUTER_PROVISIONING_KEY is not configured — cannot provision keys',
      );
    }
    return key;
  }

  /** Crée une clé OpenRouter. Le secret n'est renvoyé qu'ici, une seule fois. */
  async createKey(
    name: string,
    opts: { limitUsd?: number | null; creatorUserId?: string | null } = {},
  ): Promise<CreatedKey> {
    const body: Record<string, unknown> = { name };
    if (opts.limitUsd != null) body.limit = opts.limitUsd;
    // creator_user_id n'est accepté que pour les clés "organization-owned" (sinon 400).
    // Hors compte org, on l'omet — le binding employé est de toute façon assuré côté DB (api_keys).
    if (opts.creatorUserId && this.config.get<string>('OPENROUTER_ORG_OWNED') === 'true') {
      body.creator_user_id = opts.creatorUserId;
    }

    const res = await fetch(`${this.baseUrl}/keys`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.provisioningKey()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      this.logger.error(`OpenRouter createKey failed (${res.status}): ${detail}`);
      throw new InternalServerErrorException('OpenRouter key provisioning failed');
    }

    const json = (await res.json()) as { key?: string; data?: { hash?: string } };
    const key = json.key;
    const hash = json.data?.hash;
    if (!key || !hash) {
      throw new InternalServerErrorException('OpenRouter returned an unexpected response');
    }
    return { key, hash };
  }

  /** Désactive une clé (offboarding / rotation). No-op silencieux si déjà absente. */
  async disableKey(hash: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/keys/${encodeURIComponent(hash)}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${this.provisioningKey()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ disabled: true }),
    });
    if (!res.ok && res.status !== 404) {
      const detail = await res.text().catch(() => '');
      this.logger.error(`OpenRouter disableKey failed (${res.status}): ${detail}`);
      throw new InternalServerErrorException('OpenRouter key disable failed');
    }
  }
}
