import { BadRequestException } from '@nestjs/common';
import { CatalogController } from '../../src/catalog/catalog.controller';

describe('CatalogController', () => {
  const catalog = () => ({
    getCatalog: jest.fn(),
    listProviders: jest.fn(),
    setProviderApproval: jest.fn(),
    listModels: jest.fn(),
    setModelApproval: jest.fn(),
  });
  const request = { user: { orgId: 'org-a', userId: 'user-a' } } as any;

  it('delegates organization-scoped provider and model settings', () => {
    const service = catalog();
    const controller = new CatalogController(service as any);

    controller.getCatalog();
    controller.listProviders(request);
    controller.updateProvider(request, 'provider-1', { approved: false });
    controller.listModels(request);
    controller.updateModel(request, 'model-1', { approved: true });

    expect(service.listProviders).toHaveBeenCalledWith('org-a');
    expect(service.setProviderApproval).toHaveBeenCalledWith(
      'org-a',
      'user-a',
      'provider-1',
      false,
    );
    expect(service.listModels).toHaveBeenCalledWith('org-a');
    expect(service.setModelApproval).toHaveBeenCalledWith(
      'org-a',
      'user-a',
      'model-1',
      true,
    );
  });

  it('rejects dashboard catalog access without an organization', () => {
    const controller = new CatalogController(catalog() as any);
    expect(() =>
      controller.listProviders({ user: { orgId: null } } as any),
    ).toThrow(BadRequestException);
    expect(() =>
      controller.listModels({ user: { orgId: null } } as any),
    ).toThrow(BadRequestException);
  });
});
