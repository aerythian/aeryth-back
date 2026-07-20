import { NotFoundException } from '@nestjs/common';
import { CatalogService } from '../../src/catalog/catalog.service';

describe('CatalogService', () => {
  const repo = () => ({
    count: jest.fn(),
    create: jest.fn((value) => value),
    save: jest.fn(async (value) => value),
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(),
    upsert: jest.fn().mockResolvedValue({}),
  });

  const service = () => {
    const providers = repo();
    const models = repo();
    const providerPolicies = repo();
    const modelPolicies = repo();
    return {
      providers,
      models,
      providerPolicies,
      modelPolicies,
      subject: new CatalogService(
        providers as any,
        models as any,
        providerPolicies as any,
        modelPolicies as any,
      ),
    };
  };

  it('seeds only an empty provider catalog and produces a proxy-safe shared view', async () => {
    const { subject, providers, models } = service();
    providers.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);

    await subject.onModuleInit();
    expect(providers.save).toHaveBeenCalled();
    providers.save.mockClear();
    await subject.onModuleInit();
    expect(providers.save).not.toHaveBeenCalled();

    providers.find.mockResolvedValue([
      {
        providerId: 'p',
        displayName: 'P',
        kind: 'api',
        hosts: null,
        approved: true,
      },
    ]);
    models.find.mockResolvedValue([
      { name: 'm', providerId: null, approved: false },
    ]);
    await expect(subject.getCatalog()).resolves.toEqual({
      providers: [
        {
          providerId: 'p',
          displayName: 'P',
          kind: 'api',
          hosts: [],
          approved: true,
        },
      ],
      models: [{ name: 'm', providerId: null, approved: false }],
    });
  });

  it('returns effective provider/model policy for only the requested organization', async () => {
    const { subject, providers, models, providerPolicies, modelPolicies } =
      service();
    providers.find.mockResolvedValue([
      {
        id: 'provider-1',
        providerId: 'openai',
        displayName: 'OpenAI',
        kind: 'api',
        hosts: [],
        approved: true,
      },
    ]);
    providerPolicies.find.mockResolvedValue([
      { providerId: 'openai', approved: false },
    ]);
    models.find.mockResolvedValue([
      { id: 'model-1', name: 'gpt-4o', providerId: 'openai', approved: true },
    ]);
    modelPolicies.find.mockResolvedValue([
      { modelId: 'model-1', approved: false },
    ]);

    await expect(subject.listProviders('org-a')).resolves.toEqual([
      expect.objectContaining({
        id: 'provider-1',
        approved: false,
        inherited: false,
      }),
    ]);
    await expect(subject.listModels('org-a')).resolves.toEqual([
      expect.objectContaining({
        id: 'model-1',
        approved: false,
        inherited: false,
      }),
    ]);
    expect(providerPolicies.find).toHaveBeenCalledWith({
      where: { orgId: 'org-a' },
    });
    expect(modelPolicies.find).toHaveBeenCalledWith({
      where: { orgId: 'org-a' },
    });
  });

  it('upserts approval overrides with both organization and actor identity', async () => {
    const { subject, providers, models, providerPolicies, modelPolicies } =
      service();
    providers.findOne.mockResolvedValue({
      id: 'provider-1',
      providerId: 'openai',
      displayName: 'OpenAI',
      kind: 'api',
      hosts: [],
      approved: true,
    });
    models.findOne.mockResolvedValue({
      id: 'model-1',
      name: 'gpt-4o',
      providerId: 'openai',
      approved: true,
    });

    await expect(
      subject.setProviderApproval('org-a', 'user-a', 'provider-1', false),
    ).resolves.toMatchObject({
      approved: false,
      inherited: false,
    });
    await expect(
      subject.setModelApproval('org-a', 'user-a', 'model-1', false),
    ).resolves.toMatchObject({
      approved: false,
      inherited: false,
    });
    expect(providerPolicies.upsert).toHaveBeenCalledWith(
      {
        orgId: 'org-a',
        providerId: 'openai',
        approved: false,
        updatedBy: 'user-a',
      },
      ['orgId', 'providerId'],
    );
    expect(modelPolicies.upsert).toHaveBeenCalledWith(
      {
        orgId: 'org-a',
        modelId: 'model-1',
        approved: false,
        updatedBy: 'user-a',
      },
      ['orgId', 'modelId'],
    );
  });

  it('enforces organization provider and model policy during event classification', async () => {
    const { subject, providers, models, providerPolicies, modelPolicies } =
      service();
    providers.find.mockResolvedValue([
      {
        id: 'provider-1',
        providerId: 'openai',
        displayName: 'OpenAI',
        kind: 'api',
        hosts: ['api.openai.com'],
        approved: true,
      },
      {
        id: 'provider-2',
        providerId: 'chatgpt-web',
        displayName: 'ChatGPT (web)',
        kind: 'shadow',
        hosts: ['chatgpt.com'],
        approved: false,
      },
    ]);
    models.find.mockResolvedValue([
      { id: 'model-1', name: 'gpt-4o', providerId: 'openai', approved: true },
    ]);

    providerPolicies.find.mockResolvedValue([
      { providerId: 'openai', approved: false },
    ]);
    await expect(
      subject.classifyUsage('org-a', {
        provider: 'openai',
        model: 'gpt-4o',
        host: 'api.openai.com',
        detectedStatus: 'approved',
      }),
    ).resolves.toBe('unapproved');

    providerPolicies.find.mockResolvedValue([]);
    modelPolicies.find.mockResolvedValue([
      { modelId: 'model-1', approved: false },
    ]);
    await expect(
      subject.classifyUsage('org-b', {
        provider: 'openai',
        model: 'gpt-4o',
        host: 'api.openai.com',
        detectedStatus: 'approved',
      }),
    ).resolves.toBe('unapproved');

    providerPolicies.find.mockResolvedValue([
      { providerId: 'chatgpt-web', approved: true },
    ]);
    modelPolicies.find.mockResolvedValue([]);
    await expect(
      subject.classifyUsage('org-c', {
        provider: 'ChatGPT (web)',
        model: null,
        host: 'chatgpt.com',
        detectedStatus: 'shadow',
      }),
    ).resolves.toBe('approved');
  });

  it('fails closed without an organization and rejects unknown catalog ids', async () => {
    const { subject, providers, models } = service();
    await expect(
      subject.classifyUsage(null, {
        provider: 'openai',
        model: null,
        host: 'api.openai.com',
        detectedStatus: 'approved',
      }),
    ).resolves.toBe('unknown');

    providers.findOne.mockResolvedValue(null);
    models.findOne.mockResolvedValue(null);
    await expect(
      subject.setProviderApproval('org-a', 'user-a', 'missing', true),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      subject.setModelApproval('org-a', 'user-a', 'missing', true),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
