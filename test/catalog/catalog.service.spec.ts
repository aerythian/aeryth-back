import { NotFoundException } from '@nestjs/common';
import { CatalogService } from '../../src/catalog/catalog.service';

describe('CatalogService', () => {
  const repo = () => ({ count: jest.fn(), create: jest.fn((v) => v), save: jest.fn(async (v) => v), find: jest.fn(), findOne: jest.fn(), delete: jest.fn() });
  it('seeds only an empty provider catalog and produces proxy-safe views', async () => {
    const providers = repo(); const models = repo(); const service = new CatalogService(providers as any, models as any);
    providers.count.mockResolvedValue(0); await service.onModuleInit(); expect(providers.save).toHaveBeenCalled();
    providers.count.mockResolvedValue(1); providers.save.mockClear(); await service.onModuleInit(); expect(providers.save).not.toHaveBeenCalled();
    providers.find.mockResolvedValue([{ providerId: 'p', displayName: 'P', kind: 'api', hosts: null, approved: true }]); models.find.mockResolvedValue([{ name: 'm', providerId: null, approved: false }]);
    await expect(service.getCatalog()).resolves.toEqual({ providers: [{ providerId: 'p', displayName: 'P', kind: 'api', hosts: [], approved: true }], models: [{ name: 'm', providerId: null, approved: false }] });
  });
  it('returns not found for missing update/delete resources', async () => {
    const providers = repo(); const models = repo(); const service = new CatalogService(providers as any, models as any);
    providers.findOne.mockResolvedValue(null); models.findOne.mockResolvedValue(null); providers.delete.mockResolvedValue({ affected: 0 }); models.delete.mockResolvedValue({ affected: 0 });
    await expect(service.updateProvider('x', {} as any)).rejects.toBeInstanceOf(NotFoundException); await expect(service.updateModel('x', {} as any)).rejects.toBeInstanceOf(NotFoundException); await expect(service.deleteProvider('x')).rejects.toBeInstanceOf(NotFoundException); await expect(service.deleteModel('x')).rejects.toBeInstanceOf(NotFoundException);
  });
});
