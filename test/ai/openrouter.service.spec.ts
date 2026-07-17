import { InternalServerErrorException, ServiceUnavailableException } from '@nestjs/common';
import { OpenRouterService } from '../../src/ai/openrouter.service';

describe('OpenRouterService', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; });
  const config = (values: Record<string, string | undefined>) => ({ get: jest.fn((key: string, fallback?: string) => values[key] ?? fallback) });

  it('requires a provisioning key before making vendor calls', async () => {
    const service = new OpenRouterService(config({ OPENROUTER_BASE_URL: 'https://router.test' }) as any);
    await expect(service.createKey('work')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('creates organization-owned keys with only allowed request fields', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ key: 'secret', data: { hash: 'hash' } }) }) as any;
    const service = new OpenRouterService(config({ OPENROUTER_BASE_URL: 'https://router.test/', OPENROUTER_PROVISIONING_KEY: 'management', OPENROUTER_ORG_OWNED: 'true' }) as any);
    await expect(service.createKey('work', { limitUsd: 2, creatorUserId: 'u1' })).resolves.toEqual({ key: 'secret', hash: 'hash' });
    expect(global.fetch).toHaveBeenCalledWith('https://router.test/keys', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer management' }), body: JSON.stringify({ name: 'work', limit: 2, creator_user_id: 'u1' }) }));
  });

  it('rejects malformed/error creation responses and tolerates already-missing revocations', async () => {
    const service = new OpenRouterService(config({ OPENROUTER_PROVISIONING_KEY: 'management' }) as any);
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 500, text: async () => 'failure' }) as any;
    await expect(service.createKey('work')).rejects.toBeInstanceOf(InternalServerErrorException);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) }) as any;
    await expect(service.createKey('work')).rejects.toBeInstanceOf(InternalServerErrorException);
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 404 }) as any;
    await expect(service.disableKey('hash/value')).resolves.toBeUndefined();
  });

  it('rejects failed key disabling while URL-encoding the management handle', async () => {
    const service = new OpenRouterService(config({ OPENROUTER_BASE_URL: 'https://router.test/', OPENROUTER_PROVISIONING_KEY: 'management' }) as any);
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 500, text: async () => 'failure' }) as any;
    await expect(service.disableKey('hash/value')).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(global.fetch).toHaveBeenCalledWith('https://router.test/keys/hash%2Fvalue', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ disabled: true }) }));
  });
});
