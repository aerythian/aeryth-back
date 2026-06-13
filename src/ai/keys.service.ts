import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiKey } from '../entities/api-key.entity';
import { User } from '../entities/user.entity';
import { encrypt } from '../common/crypto.util';
import { OpenRouterService } from './openrouter.service';
import { ProvisionKeyDto } from './dto/provision-key.dto';
import { AddKeyDto } from './dto/add-key.dto';

/** Vue publique d'une clé — JAMAIS de secret ni de ciphertext. */
export interface ApiKeyView {
  id: string;
  provider: string;
  source: string;
  name: string;
  keyHash: string | null;
  limitUsd: string | null;
  disabled: boolean;
  createdAt: Date;
}

/** Résolution clé → employé, pour binder les events. */
export interface KeyOwner {
  apiKeyId: string;
  userId: string;
  employeeId: string | null;
  orgId: string | null;
}

@Injectable()
export class KeysService {
  constructor(
    @InjectRepository(ApiKey) private readonly repo: Repository<ApiKey>,
    private readonly openRouter: OpenRouterService,
  ) {}

  /** Provisionne une clé OpenRouter, la chiffre, la lie à l'employé. Renvoie le secret UNE fois. */
  async provision(
    user: User,
    dto: ProvisionKeyDto,
    actorUserId: string,
  ): Promise<{ key: string } & ApiKeyView> {
    const name = dto.name ?? `OpenRouter — ${user.employeeId ?? user.email}`;
    const { key, hash } = await this.openRouter.createKey(name, {
      limitUsd: dto.limitUsd ?? null,
      creatorUserId: user.employeeId ?? user.id,
    });

    const saved = await this.repo.save(
      this.repo.create({
        userId: user.id,
        employeeId: user.employeeId ?? null,
        orgId: user.orgId ?? null,
        provider: 'openrouter',
        source: 'provisioned',
        name,
        keyHash: hash,
        ciphertext: encrypt(key),
        limitUsd: dto.limitUsd != null ? dto.limitUsd.toFixed(6) : null,
        createdBy: actorUserId,
      }),
    );

    return { key, ...this.toView(saved) };
  }

  /** Enregistre une clé externe (BYOK) fournie par l'employé. */
  async addExternal(user: User, dto: AddKeyDto, actorUserId: string): Promise<ApiKeyView> {
    const saved = await this.repo.save(
      this.repo.create({
        userId: user.id,
        employeeId: user.employeeId ?? null,
        orgId: user.orgId ?? null,
        provider: dto.provider,
        source: 'byok',
        name: dto.name,
        keyHash: null,
        ciphertext: encrypt(dto.key),
        limitUsd: dto.limitUsd != null ? dto.limitUsd.toFixed(6) : null,
        createdBy: actorUserId,
      }),
    );
    return this.toView(saved);
  }

  /** Liste les clés d'un user (metadata uniquement, jamais le secret). */
  async list(userId: string): Promise<ApiKeyView[]> {
    const rows = await this.repo.find({ where: { userId }, order: { createdAt: 'DESC' } });
    return rows.map((r) => this.toView(r));
  }

  /** Révoque une clé du user (désactive côté OpenRouter si provisionnée). */
  async revoke(id: string, userId: string): Promise<void> {
    const key = await this.repo.findOne({ where: { id, userId } });
    if (!key) throw new NotFoundException('API key not found');
    if (key.provider === 'openrouter' && key.keyHash) {
      await this.openRouter.disableKey(key.keyHash);
    }
    key.disabled = true;
    await this.repo.save(key);
  }

  /** Résout une clé OpenRouter via son hash → employé propriétaire. */
  async resolveByHash(keyHash: string): Promise<KeyOwner | null> {
    const key = await this.repo.findOne({ where: { keyHash } });
    return key ? this.toOwner(key) : null;
  }

  /** Résout une clé via son id → employé propriétaire. */
  async resolveById(id: string): Promise<KeyOwner | null> {
    const key = await this.repo.findOne({ where: { id } });
    return key ? this.toOwner(key) : null;
  }

  private toOwner(key: ApiKey): KeyOwner {
    return {
      apiKeyId: key.id,
      userId: key.userId,
      employeeId: key.employeeId,
      orgId: key.orgId,
    };
  }

  private toView(key: ApiKey): ApiKeyView {
    return {
      id: key.id,
      provider: key.provider,
      source: key.source,
      name: key.name,
      keyHash: key.keyHash,
      limitUsd: key.limitUsd,
      disabled: key.disabled,
      createdAt: key.createdAt,
    };
  }
}
