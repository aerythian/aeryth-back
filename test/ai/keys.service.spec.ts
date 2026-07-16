import { NotFoundException } from '@nestjs/common';
import { KeysService } from '../../src/ai/keys.service';

describe('KeysService', () => {
  const repository = () => ({ create: jest.fn((v) => v), save: jest.fn(async (v) => ({ id: 'key-1', createdAt: new Date(), disabled: false, ...v })), find: jest.fn(), findOne: jest.fn() });
  const user: any = { id: 'u1', email: 'user@example.com', employeeId: 'employee-1', orgId: 'org-1' };
  it('provisions a key once and returns only a metadata view plus the one-time secret', async () => {
    const repo = repository(); const openRouter = { createKey: jest.fn().mockResolvedValue({ key: 'secret', hash: 'hash' }) }; const service = new KeysService(repo as any, openRouter as any);
    const result = await service.provision(user, { name: 'Work', limitUsd: 2 } as any, 'u1');
    expect(result).toMatchObject({ key: 'secret', keyHash: 'hash' });
    expect(result).not.toHaveProperty('ciphertext');
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ ciphertext: expect.any(String), createdBy: 'u1', orgId: 'org-1' }));
  });
  it('scopes listing/revocation and resolves ownership without ciphertext disclosure', async () => {
    const repo = repository(); const openRouter = { disableKey: jest.fn() }; const service = new KeysService(repo as any, openRouter as any);
    repo.find.mockResolvedValue([{ id: 'k1', provider: 'openrouter', source: 'byok', name: 'n', keyHash: null, limitUsd: null, disabled: false, createdAt: new Date(), ciphertext: 'never' }]);
    await expect(service.list('u1')).resolves.toEqual([expect.not.objectContaining({ ciphertext: expect.anything() })]);
    repo.findOne.mockResolvedValue(null); await expect(service.revoke('missing', 'u1')).rejects.toBeInstanceOf(NotFoundException);
    repo.findOne.mockResolvedValue({ id: 'k1', userId: 'u1', employeeId: 'e1', orgId: 'org-1', provider: 'openrouter', keyHash: 'hash', disabled: false }); await service.revoke('k1', 'u1');
    expect(openRouter.disableKey).toHaveBeenCalledWith('hash'); expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ disabled: true }));
    await expect(service.resolveByHash('hash')).resolves.toEqual({ apiKeyId: 'k1', userId: 'u1', employeeId: 'e1', orgId: 'org-1' });
  });

  it('stores BYOK keys, revokes non-OpenRouter keys locally, and handles missing owners', async () => {
    const repo = repository(); const openRouter = { disableKey: jest.fn() }; const service = new KeysService(repo as any, openRouter as any);
    await expect(service.addExternal(user, { provider: 'anthropic', name: 'Personal', key: 'secret', limitUsd: 1.5 } as any, 'admin-1')).resolves.toMatchObject({ provider: 'anthropic', source: 'byok', limitUsd: '1.500000' });
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ provider: 'anthropic', ciphertext: expect.any(String), createdBy: 'admin-1' }));
    repo.findOne.mockResolvedValueOnce({ id: 'external', userId: 'u1', provider: 'anthropic', keyHash: null, disabled: false });
    await service.revoke('external', 'u1');
    expect(openRouter.disableKey).not.toHaveBeenCalled();
    repo.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await expect(service.resolveByHash('none')).resolves.toBeNull(); await expect(service.resolveById('none')).resolves.toBeNull();
  });
});
