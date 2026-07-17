import { CatalogController } from '../../src/catalog/catalog.controller';
describe('CatalogController', () => {
  it('delegates catalog administration and only sends supplied pricing fields', async () => {
    const catalog = { getCatalog: jest.fn(), listProviders: jest.fn(), createProvider: jest.fn(), updateProvider: jest.fn(), deleteProvider: jest.fn(), listModels: jest.fn(), createModel: jest.fn(), updateModel: jest.fn(), deleteModel: jest.fn() };
    const pricing = { listPricing: jest.fn(), sync: jest.fn(), upsertManual: jest.fn() };
    const controller = new CatalogController(catalog as any, pricing as any);
    controller.getCatalog(); controller.listProviders(); controller.createProvider({ name: 'p' } as any); controller.updateProvider('p', { approved: true } as any); controller.deleteProvider('p');
    controller.listModels(); controller.createModel({ id: 'm' } as any); controller.updateModel('m', { approved: true } as any); controller.deleteModel('m'); controller.listPricing(); controller.syncPricing();
    controller.updatePricing('gpt', { priceIn: 1, co2Per1k: 2 } as any);
    expect(catalog.updateProvider).toHaveBeenCalledWith('p', { approved: true });
    expect(pricing.upsertManual).toHaveBeenCalledWith('gpt', { priceIn: '1', co2Per1k: '2' });
  });
});
