import { ContentService } from './content.service';

describe('ContentService raw-prompt audit', () => {
  it('records metadata-only audit data after a scoped raw prompt read', async () => {
    const row = { eventRef: 'event-1', userId: 'member:org-1', ciphertext: 'invalid' };
    const qb = { leftJoin: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), getOne: jest.fn().mockResolvedValue(row) };
    const rawRepo = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    const accessRepo = { create: jest.fn((v) => v), save: jest.fn().mockResolvedValue(undefined) };
    const service = new ContentService(rawRepo as any, accessRepo as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { get: jest.fn().mockReturnValue('30') } as any);
    jest.spyOn(require('../common/crypto.util'), 'decrypt').mockReturnValue('decrypted');

    await expect(service.readRaw('org-1', 'admin-1', 'event-1')).resolves.toMatchObject({ prompt: 'decrypted' });
    expect(accessRepo.save).toHaveBeenCalledWith({ orgId: 'org-1', actorUserId: 'admin-1', action: 'read', eventRef: 'event-1' });
  });
});
