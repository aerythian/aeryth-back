import { PricingService } from '../../src/catalog/pricing.service';

describe('PricingService', () => {
  const repo = () => ({ find: jest.fn().mockResolvedValue([]), findOne: jest.fn(), create: jest.fn((v) => v), save: jest.fn(async (v) => v) });
  it('normalizes model aliases and calculates free/fallback pricing safely', () => {
    const service = new PricingService(repo() as any, { get: jest.fn().mockReturnValue('https://example.test/') } as any);
    expect(PricingService.normalize('Anthropic/claude-opus-4.8:free')).toBe('claude-opus-4-8');
    expect(service.computeCostUsd('model:free', 1000, 1000)).toBe(0);
    expect(service.computeCostUsd(null, 1, 1)).toBeGreaterThan(0);
    expect(service.computeCo2g(null, null, null)).toBe(0);
  });
  it('creates a manual override using normalized id and reloads cache', async () => {
    const store = repo(); const service = new PricingService(store as any, { get: jest.fn().mockReturnValue('https://example.test') } as any);
    await expect(service.upsertManual('OpenAI/gpt-5.5', { priceIn: '0.1' } as any)).resolves.toMatchObject({ model: 'gpt-5-5', source: 'manual', priceIn: '0.1' });
    expect(store.save).toHaveBeenCalled();
  });

  it('synchronizes valid OpenRouter prices while preserving manual entries and skipping invalid rows', async () => {
    const originalFetch = global.fetch;
    const manual: any = { model: 'manual', source: 'manual', priceIn: '9', priceOut: '9', co2Per1k: '9' };
    const store = repo(); store.find.mockResolvedValue([manual]);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [
      { id: 'OpenAI/gpt-5.5', pricing: { prompt: '0.1', completion: '0.2' } },
      { id: 'manual', pricing: { prompt: '1', completion: '1' } },
      { id: 'bad', pricing: { prompt: '-1', completion: '0.1' } },
    ] }) }) as any;
    const service = new PricingService(store as any, { get: jest.fn().mockReturnValue('https://router.test') } as any);
    await expect(service.sync()).resolves.toEqual({ synced: 1, skipped: 2 });
    expect(store.save).toHaveBeenCalledWith([expect.objectContaining({ model: 'gpt-5-5', source: 'openrouter', priceIn: '0.1' })]);
    global.fetch = originalFetch;
  });
});
