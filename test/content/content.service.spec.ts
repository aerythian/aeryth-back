import { ContentService } from '../../src/content/content.service';

describe('ContentService raw-prompt audit', () => {
  it('records metadata-only audit data after a scoped raw prompt read', async () => {
    const row = { eventRef: 'event-1', userId: 'member:org-1', ciphertext: 'invalid' };
    const qb = { leftJoin: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), getOne: jest.fn().mockResolvedValue(row) };
    const rawRepo = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    const accessRepo = { create: jest.fn((v) => v), save: jest.fn().mockResolvedValue(undefined) };
    const service = new ContentService(rawRepo as any, accessRepo as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { get: jest.fn().mockReturnValue('30') } as any);
    jest.spyOn(require('../../src/common/crypto.util'), 'decrypt').mockReturnValue('decrypted');

    await expect(service.readRaw('org-1', 'admin-1', 'event-1')).resolves.toMatchObject({ prompt: 'decrypted' });
    expect(accessRepo.save).toHaveBeenCalledWith({ orgId: 'org-1', actorUserId: 'admin-1', action: 'read', eventRef: 'event-1' });
  });

  it('enforces the full-mode kill switch before any content storage', async () => {
    const rawRepo = { createQueryBuilder: jest.fn() };
    const mode = { isContentAnalysisEnabled: jest.fn().mockResolvedValue(false) };
    const service = new ContentService(rawRepo as any, {} as any, {} as any, mode as any, {} as any, {} as any, { resolveByHash: jest.fn().mockResolvedValue({ orgId: 'org-1' }) } as any, {} as any, { get: jest.fn().mockReturnValue('30') } as any);
    await expect(service.classifyAndStore({ eventRef: 'e1', requestBody: 'project ticket', apiKeyHash: 'hash' } as any)).rejects.toThrow('kill switch');
    expect(mode.isContentAnalysisEnabled).toHaveBeenCalledWith('org-1');
    expect(rawRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('stores encrypted content, derives analytics, and uses key ownership over supplied user ids', async () => {
    const rawRepo = { create: jest.fn((v) => v), save: jest.fn(), createQueryBuilder: jest.fn() };
    const eventRepo = { update: jest.fn().mockResolvedValue(undefined) };
    const vector = { upsertPromptVector: jest.fn() };
    const service = new ContentService(rawRepo as any, { create: jest.fn((v) => v), save: jest.fn() } as any, eventRepo as any, { isContentAnalysisEnabled: jest.fn().mockResolvedValue(true) } as any, { embed: jest.fn().mockResolvedValue([0.1]) } as any, vector as any, { resolveByHash: jest.fn().mockResolvedValue({ employeeId: 'member-1', apiKeyId: 'key-1', orgId: 'org-1' }) } as any, { classifyRisk: jest.fn().mockResolvedValue({ classification: 'pro', riskLevel: 'high', sensitivityScore: 90, categories: ['credentials'] }) } as any, { get: jest.fn().mockReturnValue('30') } as any);
    await expect(service.classifyAndStore({ eventRef: 'e1', requestBody: 'project credentials', apiKeyHash: 'hash', userId: 'untrusted', provider: 'openai' } as any)).resolves.toMatchObject({ classification: 'pro', riskLevel: 'high', judge: 'llm' });
    expect(vector.upsertPromptVector).toHaveBeenCalledWith(expect.objectContaining({ eventRef: 'e1', userId: 'member-1', apiKeyId: 'key-1' }));
    expect(rawRepo.save).toHaveBeenCalledWith(expect.objectContaining({ userId: 'member-1', ciphertext: expect.any(String) }));
    expect(eventRepo.update).toHaveBeenCalledWith({ eventRef: 'e1' }, expect.objectContaining({ classification: 'pro', riskLevel: 'high' }));
  });

  it('falls back to local classification and erases raw/vector data by user', async () => {
    const rawRepo = { create: jest.fn((v) => v), save: jest.fn(), find: jest.fn().mockResolvedValue([{ eventRef: 'e1' }, { eventRef: 'e2' }]), delete: jest.fn(), createQueryBuilder: jest.fn() };
    const vector = { upsertPromptVector: jest.fn(), deleteByRefs: jest.fn() };
    const service = new ContentService(rawRepo as any, { create: jest.fn((v) => v), save: jest.fn() } as any, { update: jest.fn().mockResolvedValue(undefined) } as any, { isContentAnalysisEnabled: jest.fn().mockResolvedValue(true) } as any, { embed: jest.fn().mockResolvedValue([0.1]) } as any, vector as any, { resolveByHash: jest.fn().mockResolvedValue({ employeeId: 'member-1', apiKeyId: 'key-1', orgId: 'org-1' }) } as any, { classifyRisk: jest.fn().mockRejectedValue(new Error('offline')) } as any, { get: jest.fn().mockReturnValue('30') } as any);
    await expect(service.classifyAndStore({ eventRef: 'e1', requestBody: 'holiday recipe', apiKeyHash: 'hash' } as any)).resolves.toMatchObject({ classification: 'perso', judge: 'regex' });
    await service.eraseUser('member-1');
    expect(vector.deleteByRefs).toHaveBeenCalledWith(['e1', 'e2']); expect(rawRepo.delete).toHaveBeenCalledWith({ userId: 'member-1' });
  });

  it('purges expired prompts, bounds raw listing, and fails closed without an organization', async () => {
    const purgeQb = { delete: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), execute: jest.fn().mockResolvedValue({ affected: 2 }) };
    const listQb = { leftJoin: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), orderBy: jest.fn().mockReturnThis(), take: jest.fn().mockReturnThis(), getMany: jest.fn().mockResolvedValue([{ eventRef: 'e1', userId: 'u1', provider: 'openai', ciphertext: 'cipher', createdAt: new Date() }]) };
    const rawRepo = { createQueryBuilder: jest.fn().mockReturnValueOnce(purgeQb).mockReturnValueOnce(listQb).mockReturnValueOnce(listQb) };
    const accessRepo = { create: jest.fn((v) => v), save: jest.fn().mockResolvedValue(undefined) };
    const service = new ContentService(rawRepo as any, accessRepo as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { get: jest.fn().mockReturnValue('30') } as any);
    jest.spyOn(require('../../src/common/crypto.util'), 'decrypt').mockReturnValue('clear');

    await expect(service.purgeExpired()).resolves.toBe(2);
    await expect(service.listRaw('org-1', 'dpo-1', 999)).resolves.toEqual([expect.objectContaining({ prompt: 'clear' })]);
    await expect(service.listRaw(null, 'dpo-1')).resolves.toEqual([expect.objectContaining({ prompt: 'clear' })]);
    expect(listQb.take).toHaveBeenCalledWith(100);
    expect(accessRepo.save).toHaveBeenCalledTimes(1);
    expect(listQb.where).toHaveBeenCalledWith('1 = 0');
  });

  it('returns semantic hits with decrypted content and tolerates missing event metadata', async () => {
    const rawRepo = { findBy: jest.fn().mockResolvedValue([{ eventRef: 'e1', userId: 'u1', ciphertext: 'cipher', provider: 'openai', createdAt: new Date('2026-01-01') }]) };
    const eventRepo = { findBy: jest.fn().mockResolvedValue([{ id: 'e1', classification: 'pro', riskLevel: 'high', sensitivityScore: 80, riskCategories: ['pii'], model: 'gpt', provider: 'openai', tokensIn: 9, ts: new Date('2026-01-02') }]) };
    const service = new ContentService(rawRepo as any, {} as any, eventRepo as any, {} as any, { embed: jest.fn().mockResolvedValue([0.2]) } as any, { search: jest.fn().mockResolvedValue([{ eventRef: 'e1', userId: null, distance: 0.2 }, { eventRef: 'e2', userId: 'u2', distance: 2 }]) } as any, {} as any, {} as any, { get: jest.fn().mockReturnValue('30') } as any);
    jest.spyOn(require('../../src/common/crypto.util'), 'decrypt').mockReturnValue('clear');
    await expect(service.semanticSearch('find this', 99, 'u1', 'org-1')).resolves.toEqual(expect.objectContaining({ results: [expect.objectContaining({ eventRef: 'e1', similarity: 0.8, text: 'clear', classification: 'pro' }), expect.objectContaining({ eventRef: 'e2', similarity: 0, text: null, classification: null })] }));
  });
});
