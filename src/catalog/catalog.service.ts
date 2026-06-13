import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiProvider } from '../entities/ai-provider.entity';
import { AiModel } from '../entities/ai-model.entity';
import { CreateProviderDto, UpdateProviderDto } from './dto/provider.dto';
import { CreateModelDto, UpdateModelDto } from './dto/model.dto';

/** Catalogue exposé au proxy (poll). Tout ce dont il a besoin pour classer un flux. */
export interface CatalogView {
  providers: { providerId: string; displayName: string; kind: string; hosts: string[]; approved: boolean }[];
  models: { name: string; providerId: string | null; approved: boolean }[];
}

/** Défauts repris du hardcode proxy (providers/catalog.ts) — seed initial idempotent. */
const DEFAULT_PROVIDERS: Omit<AiProvider, 'id' | 'createdAt' | 'updatedAt'>[] = [
  { providerId: 'anthropic', displayName: 'Anthropic', kind: 'api', hosts: ['api.anthropic.com'], approved: true },
  { providerId: 'openai', displayName: 'OpenAI', kind: 'api', hosts: ['api.openai.com'], approved: true },
  { providerId: 'google', displayName: 'Google', kind: 'api', hosts: ['generativelanguage.googleapis.com'], approved: true },
  { providerId: 'azure', displayName: 'Azure OpenAI', kind: 'api', hosts: ['openai.azure.com'], approved: true },
  { providerId: 'openrouter', displayName: 'OpenRouter', kind: 'api', hosts: ['openrouter.ai'], approved: true },
  { providerId: 'claude-web', displayName: 'Claude (web)', kind: 'shadow', hosts: ['claude.ai'], approved: false },
  { providerId: 'chatgpt-web', displayName: 'ChatGPT (web)', kind: 'shadow', hosts: ['chatgpt.com', 'chat.openai.com'], approved: false },
  { providerId: 'gemini-web', displayName: 'Gemini (web)', kind: 'shadow', hosts: ['gemini.google.com'], approved: false },
  { providerId: 'perplexity', displayName: 'Perplexity', kind: 'shadow', hosts: ['perplexity.ai', 'www.perplexity.ai'], approved: false },
  { providerId: 'copilot', displayName: 'Microsoft Copilot', kind: 'shadow', hosts: ['copilot.microsoft.com'], approved: false },
  { providerId: 'mistral-web', displayName: 'Mistral (web)', kind: 'shadow', hosts: ['chat.mistral.ai'], approved: false },
];

@Injectable()
export class CatalogService implements OnModuleInit {
  private readonly logger = new Logger(CatalogService.name);

  constructor(
    @InjectRepository(AiProvider) private readonly providers: Repository<AiProvider>,
    @InjectRepository(AiModel) private readonly models: Repository<AiModel>,
  ) {}

  /** Migration/seed idempotent: charge le catalogue hardcodé si la table est vide. */
  async onModuleInit(): Promise<void> {
    const count = await this.providers.count();
    if (count === 0) {
      await this.providers.save(this.providers.create(DEFAULT_PROVIDERS));
      this.logger.log(`catalogue seedé: ${DEFAULT_PROVIDERS.length} providers (défauts proxy)`);
    }
  }

  // --- vue proxy ---
  async getCatalog(): Promise<CatalogView> {
    const [providers, models] = await Promise.all([
      this.providers.find({ order: { kind: 'ASC', displayName: 'ASC' } }),
      this.models.find({ order: { name: 'ASC' } }),
    ]);
    return {
      providers: providers.map((p) => ({
        providerId: p.providerId,
        displayName: p.displayName,
        kind: p.kind,
        hosts: p.hosts ?? [],
        approved: p.approved,
      })),
      models: models.map((m) => ({ name: m.name, providerId: m.providerId, approved: m.approved })),
    };
  }

  // --- providers CRUD ---
  listProviders(): Promise<AiProvider[]> {
    return this.providers.find({ order: { kind: 'ASC', displayName: 'ASC' } });
  }
  createProvider(dto: CreateProviderDto): Promise<AiProvider> {
    return this.providers.save(
      this.providers.create({
        providerId: dto.providerId,
        displayName: dto.displayName,
        kind: dto.kind,
        hosts: dto.hosts,
        approved: dto.approved ?? true,
      }),
    );
  }
  async updateProvider(id: string, dto: UpdateProviderDto): Promise<AiProvider> {
    const p = await this.providers.findOne({ where: { id } });
    if (!p) throw new NotFoundException('provider not found');
    Object.assign(p, dto);
    return this.providers.save(p);
  }
  async deleteProvider(id: string): Promise<{ ok: true }> {
    const res = await this.providers.delete({ id });
    if (!res.affected) throw new NotFoundException('provider not found');
    return { ok: true };
  }

  // --- models CRUD ---
  listModels(): Promise<AiModel[]> {
    return this.models.find({ order: { name: 'ASC' } });
  }
  createModel(dto: CreateModelDto): Promise<AiModel> {
    return this.models.save(
      this.models.create({
        name: dto.name,
        providerId: dto.providerId ?? null,
        approved: dto.approved ?? true,
      }),
    );
  }
  async updateModel(id: string, dto: UpdateModelDto): Promise<AiModel> {
    const m = await this.models.findOne({ where: { id } });
    if (!m) throw new NotFoundException('model not found');
    Object.assign(m, dto);
    return this.models.save(m);
  }
  async deleteModel(id: string): Promise<{ ok: true }> {
    const res = await this.models.delete({ id });
    if (!res.affected) throw new NotFoundException('model not found');
    return { ok: true };
  }
}
