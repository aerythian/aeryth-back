import { TelemetryController } from '../../src/telemetry/telemetry.controller';

describe('TelemetryController tenant scoping', () => {
  it('uses the authenticated organization for every connector operation', async () => {
    const telemetry = Object.fromEntries(['list', 'create', 'get', 'update', 'remove', 'test', 'health'].map((name) => [name, jest.fn().mockResolvedValue({})]));
    const controller = new TelemetryController(telemetry as any);
    const req = { user: { orgId: 'org-1' } } as any;
    await controller.list(req); await controller.create(req, { name: 'Collector', endpoint: 'https://otel.example' });
    await controller.get(req, 'c1'); await controller.update(req, 'c1', { enabled: false }); await controller.remove(req, 'c1');
    await controller.test(req, 'c1'); await controller.health(req, 'c1');
    expect(telemetry.list).toHaveBeenCalledWith('org-1');
    expect(telemetry.create).toHaveBeenCalledWith('org-1', expect.objectContaining({ name: 'Collector' }));
    expect(telemetry.get).toHaveBeenCalledWith('org-1', 'c1');
    expect(telemetry.update).toHaveBeenCalledWith('org-1', 'c1', expect.objectContaining({ enabled: false }));
    expect(telemetry.remove).toHaveBeenCalledWith('org-1', 'c1');
    expect(telemetry.test).toHaveBeenCalledWith('org-1', 'c1');
    expect(telemetry.health).toHaveBeenCalledWith('org-1', 'c1');
  });
});
