import { BindController } from '../../src/org/bind.controller';

describe('BindController', () => {
  it('uses the direct caller IP and strips only the IPv4-mapped prefix', async () => {
    const org = { bindKeyToIp: jest.fn().mockResolvedValue({ ok: true }) };
    const controller = new BindController(org as any);
    await controller.bind({ secret: 'secret' }, '::ffff:192.0.2.1');
    expect(org.bindKeyToIp).toHaveBeenCalledWith('secret', '192.0.2.1');
  });
});
