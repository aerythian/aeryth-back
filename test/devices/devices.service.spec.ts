import { ForbiddenException } from '@nestjs/common';
import { DevicesService } from '../../src/devices/devices.service';

describe('DevicesService tenant enforcement', () => {
  const repo = () => ({ findOne: jest.fn(), find: jest.fn(), create: jest.fn((v) => v), save: jest.fn(async (v) => v) });
  const keyRepo = () => ({ findOne: jest.fn(), find: jest.fn(), create: jest.fn((v) => v), save: jest.fn(async (v) => v) });

  it('rejects cross-organization key and device overwrites', async () => {
    const devices = repo(); const keys = keyRepo();
    keys.findOne.mockResolvedValue({ org: 'org-a' });
    devices.findOne.mockResolvedValue({ org: 'org-a' });
    const service = new DevicesService(devices as any, keys as any);
    await expect(service.upsertKey('a'.repeat(64), 'u1', 'org-b')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.upsert('10.0.0.1', 'u1', undefined, 'org-b')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('requires an organization for writes and scopes identity listings', async () => {
    const devices = repo(); const keys = keyRepo(); const service = new DevicesService(devices as any, keys as any);
    await expect(service.upsertKey('a'.repeat(64), 'u1', null)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.upsert('10.0.0.1', 'u1', undefined, null)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.list(null)).resolves.toEqual([]);
    await expect(service.listKeys(null)).resolves.toEqual([]);
    await service.list('org-a');
    await service.listKeys('org-a');
    expect(devices.find).toHaveBeenCalledWith({ where: { org: 'org-a' }, order: { updatedAt: 'DESC' } });
    expect(keys.find).toHaveBeenCalledWith({ where: { org: 'org-a' }, order: { updatedAt: 'DESC' } });
  });

  it('auto-registers unknown devices without assigning them to an organization', async () => {
    const devices = repo(); const keys = keyRepo(); devices.findOne.mockResolvedValue(null);
    const service = new DevicesService(devices as any, keys as any);
    await expect(service.resolve('10.0.0.2')).resolves.toEqual({ userId: '10.0.0.2', hostname: null, org: null });
    expect(devices.save).toHaveBeenCalledWith(expect.objectContaining({ org: null, userId: '10.0.0.2' }));
  });
  it('resolves existing identities and updates same-organization records', async () => {
    const devices = repo(); const keys = keyRepo();
    keys.findOne.mockResolvedValueOnce({ userId: 'u1', org: 'org-a' }).mockResolvedValueOnce({ org: 'org-a', old: true });
    devices.findOne.mockResolvedValueOnce({ userId: 'u2', hostname: 'host', org: 'org-a' }).mockResolvedValueOnce({ org: 'org-a', old: true });
    const service = new DevicesService(devices as any, keys as any);
    await expect(service.resolveKey('hash')).resolves.toEqual({ userId: 'u1', org: 'org-a' });
    await expect(service.resolve('10.0.0.3')).resolves.toEqual({ userId: 'u2', hostname: 'host', org: 'org-a' });
    await service.upsertKey('hash', 'u3', 'org-a'); await service.upsert('10.0.0.3', 'u3', 'new-host', 'org-a');
    expect(keys.save).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u3', org: 'org-a' }));
    expect(devices.save).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u3', hostname: 'new-host', org: 'org-a' }));
  });
});
