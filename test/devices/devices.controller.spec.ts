import { DevicesController } from '../../src/devices/devices.controller';

describe('DevicesController', () => {
  const req = { user: { orgId: 'org-1' } } as any;
  it('derives the organization exclusively from the authenticated request', async () => {
    const devices = { resolve: jest.fn(), resolveKey: jest.fn(), upsertKey: jest.fn(), list: jest.fn(), listKeys: jest.fn(), upsert: jest.fn() };
    const controller = new DevicesController(devices as any);
    await controller.upsertKey(req, { keySha256: 'a'.repeat(64), userId: 'u1' });
    await controller.upsert(req, { ip: '10.0.0.1', userId: 'u1', hostname: 'laptop' });
    await controller.list(req);
    await controller.listKeys(req);
    expect(devices.upsertKey).toHaveBeenCalledWith('a'.repeat(64), 'u1', 'org-1');
    expect(devices.upsert).toHaveBeenCalledWith('10.0.0.1', 'u1', 'laptop', 'org-1');
    expect(devices.list).toHaveBeenCalledWith('org-1');
    expect(devices.listKeys).toHaveBeenCalledWith('org-1');
  });

  it('normalizes an unknown key lookup to a null identity', async () => {
    const controller = new DevicesController({ resolveKey: jest.fn().mockResolvedValue(null) } as any);
    await expect(controller.resolveKey('unknown')).resolves.toEqual({ userId: null, org: null });
  });
});
