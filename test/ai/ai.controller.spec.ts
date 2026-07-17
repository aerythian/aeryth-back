import { AiController } from '../../src/ai/ai.controller';
describe('AiController', () => {
  it('binds all key operations to the authenticated user', async () => {
    const ai = { chat: jest.fn().mockResolvedValue('answer') }; const keys = { provision: jest.fn(), addExternal: jest.fn(), list: jest.fn(), revoke: jest.fn() }; const users = { findById: jest.fn().mockResolvedValue({ id: 'u1' }) };
    const controller = new AiController(ai as any, keys as any, users as any); const req = { user: { userId: 'u1' } } as any;
    await expect(controller.chat({ files: [], query: 'q' } as any)).resolves.toEqual({ response: 'answer' });
    await controller.provisionKey({} as any, req); await controller.addKey({} as any, req); await controller.listKeys(req); await controller.revokeKey('key-1', req);
    expect(keys.provision).toHaveBeenCalledWith({ id: 'u1' }, {}, 'u1'); expect(keys.addExternal).toHaveBeenCalledWith({ id: 'u1' }, {}, 'u1'); expect(keys.list).toHaveBeenCalledWith('u1'); expect(keys.revoke).toHaveBeenCalledWith('key-1', 'u1');
  });
});
