import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiProvider } from '../entities/ai-provider.entity';
import { AiModel } from '../entities/ai-model.entity';
import { OrganizationProviderPolicy } from '../entities/organization-provider-policy.entity';
import { OrganizationModelPolicy } from '../entities/organization-model-policy.entity';

/** Catalog metadata exposed to the proxy. Approval values here are platform defaults. */
export interface CatalogView {
  providers: {
    providerId: string;
    displayName: string;
    kind: string;
    hosts: string[];
    approved: boolean;
  }[];
  models: { name: string; providerId: string | null; approved: boolean }[];
}

export interface OrganizationProviderView {
  id: string;
  providerId: string;
  displayName: string;
  kind: string;
  hosts: string[];
  approved: boolean;
  inherited: boolean;
}

export interface OrganizationModelView {
  id: string;
  name: string;
  providerId: string | null;
  approved: boolean;
  inherited: boolean;
}

interface ClassificationPolicy {
  providers: AiProvider[];
  models: AiModel[];
  providerPolicies: OrganizationProviderPolicy[];
  modelPolicies: OrganizationModelPolicy[];
}

/** Initial platform catalog. Organizations inherit these defaults until they set an override. */
const DEFAULT_PROVIDERS: Omit<AiProvider, 'id' | 'createdAt' | 'updatedAt'>[] =
  [
    {
      providerId: 'anthropic',
      displayName: 'Anthropic',
      kind: 'api',
      hosts: ['api.anthropic.com'],
      approved: true,
    },
    {
      providerId: 'openai',
      displayName: 'OpenAI',
      kind: 'api',
      hosts: ['api.openai.com'],
      approved: true,
    },
    {
      providerId: 'google',
      displayName: 'Google',
      kind: 'api',
      hosts: ['generativelanguage.googleapis.com'],
      approved: true,
    },
    {
      providerId: 'azure',
      displayName: 'Azure OpenAI',
      kind: 'api',
      hosts: ['openai.azure.com'],
      approved: true,
    },
    {
      providerId: 'openrouter',
      displayName: 'OpenRouter',
      kind: 'api',
      hosts: ['openrouter.ai'],
      approved: true,
    },
    {
      providerId: 'claude-web',
      displayName: 'Claude (web)',
      kind: 'shadow',
      hosts: ['claude.ai'],
      approved: false,
    },
    {
      providerId: 'chatgpt-web',
      displayName: 'ChatGPT (web)',
      kind: 'shadow',
      hosts: ['chatgpt.com', 'chat.openai.com'],
      approved: false,
    },
    {
      providerId: 'gemini-web',
      displayName: 'Gemini (web)',
      kind: 'shadow',
      hosts: ['gemini.google.com'],
      approved: false,
    },
    {
      providerId: 'perplexity',
      displayName: 'Perplexity',
      kind: 'shadow',
      hosts: ['perplexity.ai', 'www.perplexity.ai'],
      approved: false,
    },
    {
      providerId: 'copilot',
      displayName: 'Microsoft Copilot',
      kind: 'shadow',
      hosts: ['copilot.microsoft.com'],
      approved: false,
    },
    {
      providerId: 'mistral-web',
      displayName: 'Mistral (web)',
      kind: 'shadow',
      hosts: ['chat.mistral.ai'],
      approved: false,
    },
  ];

@Injectable()
export class CatalogService implements OnModuleInit {
  private readonly logger = new Logger(CatalogService.name);
  private readonly classificationCache = new Map<
    string,
    { expiresAt: number; policy: Promise<ClassificationPolicy> }
  >();
  private static readonly CLASSIFICATION_CACHE_MS = 5_000;

  constructor(
    @InjectRepository(AiProvider)
    private readonly providers: Repository<AiProvider>,
    @InjectRepository(AiModel) private readonly models: Repository<AiModel>,
    @InjectRepository(OrganizationProviderPolicy)
    private readonly providerPolicies: Repository<OrganizationProviderPolicy>,
    @InjectRepository(OrganizationModelPolicy)
    private readonly modelPolicies: Repository<OrganizationModelPolicy>,
  ) {}

  async onModuleInit(): Promise<void> {
    const count = await this.providers.count();
    if (count === 0) {
      await this.providers.save(this.providers.create(DEFAULT_PROVIDERS));
      this.logger.log(
        `catalog seeded with ${DEFAULT_PROVIDERS.length} provider defaults`,
      );
    }
  }

  /** Infrastructure view. Shared metadata and platform defaults only. */
  async getCatalog(): Promise<CatalogView> {
    const [providers, models] = await Promise.all([
      this.providers.find({ order: { kind: 'ASC', displayName: 'ASC' } }),
      this.models.find({ order: { name: 'ASC' } }),
    ]);
    return {
      providers: providers.map((provider) => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        kind: provider.kind,
        hosts: provider.hosts ?? [],
        approved: provider.approved,
      })),
      models: models.map((model) => ({
        name: model.name,
        providerId: model.providerId,
        approved: model.approved,
      })),
    };
  }

  async listProviders(orgId: string): Promise<OrganizationProviderView[]> {
    const [providers, policies] = await Promise.all([
      this.providers.find({ order: { kind: 'ASC', displayName: 'ASC' } }),
      this.providerPolicies.find({ where: { orgId } }),
    ]);
    const byProvider = new Map(
      policies.map((policy) => [policy.providerId, policy]),
    );
    return providers.map((provider) =>
      this.providerView(provider, byProvider.get(provider.providerId)),
    );
  }

  async setProviderApproval(
    orgId: string,
    actorUserId: string,
    id: string,
    approved: boolean,
  ): Promise<OrganizationProviderView> {
    const provider = await this.providers.findOne({ where: { id } });
    if (!provider) throw new NotFoundException('provider not found');
    await this.providerPolicies.upsert(
      {
        orgId,
        providerId: provider.providerId,
        approved,
        updatedBy: actorUserId,
      },
      ['orgId', 'providerId'],
    );
    this.classificationCache.delete(orgId);
    return this.providerView(provider, {
      approved,
    } as OrganizationProviderPolicy);
  }

  async listModels(orgId: string): Promise<OrganizationModelView[]> {
    const [models, policies] = await Promise.all([
      this.models.find({ order: { providerId: 'ASC', name: 'ASC' } }),
      this.modelPolicies.find({ where: { orgId } }),
    ]);
    const byModel = new Map(policies.map((policy) => [policy.modelId, policy]));
    return models.map((model) => this.modelView(model, byModel.get(model.id)));
  }

  async setModelApproval(
    orgId: string,
    actorUserId: string,
    id: string,
    approved: boolean,
  ): Promise<OrganizationModelView> {
    const model = await this.models.findOne({ where: { id } });
    if (!model) throw new NotFoundException('model not found');
    await this.modelPolicies.upsert(
      { orgId, modelId: model.id, approved, updatedBy: actorUserId },
      ['orgId', 'modelId'],
    );
    this.classificationCache.delete(orgId);
    return this.modelView(model, { approved } as OrganizationModelPolicy);
  }

  /**
   * Recompute tool status after the event has been attributed to an organization.
   * The proxy-provided status is only a detection hint; organization policy is authoritative.
   */
  async classifyUsage(
    orgId: string | null,
    input: {
      provider: string | null;
      model: string | null;
      host: string;
      detectedStatus: string;
    },
  ): Promise<'approved' | 'unapproved' | 'shadow' | 'unknown'> {
    if (!orgId) return 'unknown';

    const { providers, models, providerPolicies, modelPolicies } =
      await this.classificationPolicy(orgId);
    const provider = this.matchProvider(providers, input.provider, input.host);
    if (!provider)
      return input.detectedStatus === 'shadow' ? 'shadow' : 'unknown';

    const providerOverride = providerPolicies.find(
      (policy) => policy.providerId === provider.providerId,
    );
    const providerApproved = providerOverride?.approved ?? provider.approved;
    if (!providerApproved)
      return provider.kind === 'shadow' ? 'shadow' : 'unapproved';

    if (!input.model) return 'approved';
    const model = models
      .filter((candidate) => candidate.name === input.model)
      .sort(
        (a, b) =>
          Number(b.providerId === provider.providerId) -
          Number(a.providerId === provider.providerId),
      )[0];
    if (!model) return 'approved';

    const modelOverride = modelPolicies.find(
      (policy) => policy.modelId === model.id,
    );
    return (modelOverride?.approved ?? model.approved)
      ? 'approved'
      : 'unapproved';
  }

  private providerView(
    provider: AiProvider,
    policy?: Pick<OrganizationProviderPolicy, 'approved'>,
  ): OrganizationProviderView {
    return {
      id: provider.id,
      providerId: provider.providerId,
      displayName: provider.displayName,
      kind: provider.kind,
      hosts: provider.hosts ?? [],
      approved: policy?.approved ?? provider.approved,
      inherited: !policy,
    };
  }

  private modelView(
    model: AiModel,
    policy?: Pick<OrganizationModelPolicy, 'approved'>,
  ): OrganizationModelView {
    return {
      id: model.id,
      name: model.name,
      providerId: model.providerId,
      approved: policy?.approved ?? model.approved,
      inherited: !policy,
    };
  }

  private matchProvider(
    providers: AiProvider[],
    providerIdOrName: string | null,
    host: string,
  ): AiProvider | undefined {
    const supplied = providerIdOrName?.toLowerCase();
    const normalizedHost = host.toLowerCase().split(':')[0];
    return providers.find(
      (provider) =>
        provider.providerId.toLowerCase() === supplied ||
        provider.displayName.toLowerCase() === supplied ||
        (provider.hosts ?? []).some((pattern) => {
          const normalizedPattern = pattern.toLowerCase();
          return (
            normalizedHost === normalizedPattern ||
            normalizedHost.endsWith(`.${normalizedPattern}`)
          );
        }),
    );
  }

  private async classificationPolicy(
    orgId: string,
  ): Promise<ClassificationPolicy> {
    const cached = this.classificationCache.get(orgId);
    if (cached && cached.expiresAt > Date.now()) return cached.policy;

    const policy = Promise.all([
      this.providers.find(),
      this.models.find(),
      this.providerPolicies.find({ where: { orgId } }),
      this.modelPolicies.find({ where: { orgId } }),
    ]).then(([providers, models, providerPolicies, modelPolicies]) => ({
      providers,
      models,
      providerPolicies,
      modelPolicies,
    }));
    this.classificationCache.set(orgId, {
      expiresAt: Date.now() + CatalogService.CLASSIFICATION_CACHE_MS,
      policy,
    });
    try {
      return await policy;
    } catch (error) {
      this.classificationCache.delete(orgId);
      throw error;
    }
  }
}
