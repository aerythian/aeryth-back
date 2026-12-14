import { randomBytes } from 'node:crypto';
import { validate } from 'class-validator';
import { SandboxController } from '../../src/sandbox/sandbox.controller';
import { SandboxService } from '../../src/sandbox/sandbox.service';
import { SandboxSecretDto } from '../../src/sandbox/dto/sandbox.dto';

const scope = { orgId: 'org', ownerId: 'owner' };
const req = { user: { orgId: 'org', userId: 'owner' } } as any;
const sandbox = { id: 's', ...scope, name: 'review', runtime: 'python' as const, createdAt: new Date(),
  config: { cpu: 1, memory: 1, timeout: 5, network: 'offline' as const } };
const online = { ...sandbox, config: { ...sandbox.config, network: 'gateway' as const } };
const run = { id: 'r', sandboxId: 's', state: 'starting', output: '', exitCode: null, createdAt: new Date() };
const start = { code: 'print(42)' };
const terminal = { state: 'completed', exitCode: 0, output: '42' };

function setup() {
  const environments = {
    find: jest.fn().mockResolvedValue([sandbox]), findBy: jest.fn().mockResolvedValue([sandbox]),
    findOneBy: jest.fn().mockResolvedValue(sandbox), countBy: jest.fn().mockResolvedValue(0),
    create: jest.fn((v) => v), save: jest.fn().mockResolvedValue(sandbox), update: jest.fn(),
  };
  const secrets = { find: jest.fn().mockResolvedValue([]), upsert: jest.fn(), delete: jest.fn(), countBy: jest.fn().mockResolvedValue(0), existsBy: jest.fn() };
  const query: any = { getMany: jest.fn().mockResolvedValue([run]) };
  for (const method of ['distinctOn', 'where', 'orderBy', 'addOrderBy']) query[method] = jest.fn().mockReturnThis();
  const runs = {
    createQueryBuilder: jest.fn().mockReturnValue(query), find: jest.fn().mockResolvedValue([]), findOneBy: jest.fn().mockResolvedValue(null),
    create: jest.fn((v) => v), save: jest.fn().mockResolvedValue({ ...run }), update: jest.fn(),
  };
  const gateway = {
    actor: jest.fn((user) => ({ orgId: user.orgId, actorId: user.userId })), models: jest.fn().mockResolvedValue({ data: [{ id: 'review' }] }),
    createKey: jest.fn().mockResolvedValue({ id: 'temporary', secret: 'mock-token' }), revokeKey: jest.fn().mockResolvedValue(undefined),
  };
  const service = new SandboxService(environments as any, secrets as any, runs as any, gateway as any);
  return { environments, secrets, runs, gateway, service, controller: new SandboxController(service) };
}

describe('Sandbox lifecycle', () => {
  const originalFetch = global.fetch;
  const send = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
  beforeEach(() => {
    global.fetch = send.mockReset();
    jest.replaceProperty(process, 'env', { ...process.env, AERYTH_SANDBOX_RUNNER_URL: 'http://runner.test',
      AERYTH_SANDBOX_RUNNER_TOKEN: 'test', AERYTH_SANDBOX_SECRET_KEY: randomBytes(32).toString('hex') });
  });
  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('creates offline environments per owner, enforces limits and refuses cross-owner access', async () => {
    const { controller, environments } = setup();
    const dto = { name: sandbox.name, runtime: sandbox.runtime };
    await expect(controller.create(req, dto)).resolves.toEqual({ id: 's' });
    expect(environments.create).toHaveBeenCalledWith({ ...scope, ...dto, config: sandbox.config });
    environments.save.mockRejectedValueOnce({ code: '23505' });
    await expect(controller.create(req, dto)).rejects.toThrow('already exists');
    environments.countBy.mockResolvedValue(20);
    await expect(controller.create(req, dto)).rejects.toThrow('limit');
    await controller.configure(req, 's', online.config);
    expect(environments.update).toHaveBeenCalledWith('s', { config: online.config });
    environments.findOneBy.mockResolvedValue(null);
    await expect(controller.history(req, 'foreign')).rejects.toThrow('not found');
    expect(environments.findOneBy).toHaveBeenLastCalledWith({ ...scope, id: 'foreign' });
  });

  it('lists only owned environments, secret names and sanitized status, never secret values or key IDs', async () => {
    const { controller, secrets, environments } = setup();
    secrets.find.mockResolvedValue([{ sandboxId: 's', name: 'TOOL_KEY', ciphertext: 'not-public' }]);
    send.mockResolvedValue(Response.json({ state: 'running', output: 'progress' }));
    const list = await controller.list(req);
    expect(environments.find).toHaveBeenCalledWith(expect.objectContaining({ where: scope }));
    expect(list).toMatchObject({ runnerEnabled: true, modelAliases: ['review'], environments: [{ secrets: ['TOOL_KEY'], latestRun: { state: 'running', output: 'progress' } }] });
    expect(JSON.stringify(list)).not.toContain('not-public');
    environments.find.mockResolvedValue([]);
    expect((await controller.list(req)).environments).toEqual([]);
  });

  it('encrypts sandbox secrets and injects them only at launch, without a gateway key offline', async () => {
    const { controller, secrets, gateway } = setup();
    const secret = { name: 'TOOL_KEY', value: 'sample value' };
    await controller.setSecret(req, 's', secret);
    const stored = secrets.upsert.mock.calls[0][0];
    expect(stored).toMatchObject({ name: secret.name, sandboxId: 's' });
    expect(stored.ciphertext).not.toContain(secret.value);
    secrets.find.mockResolvedValue([stored]);
    send.mockResolvedValue(new Response(null, { status: 202 }));
    await controller.start(req, 's', start);
    expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toMatchObject({ network: 'offline', code: start.code, variables: { TOOL_KEY: secret.value } });
    expect(gateway.createKey).not.toHaveBeenCalled();
    await controller.removeSecret(req, 's', secret.name);
    expect(secrets.delete).toHaveBeenCalledWith({ sandboxId: 's', name: secret.name });
    secrets.countBy.mockResolvedValue(16);
    await expect(controller.setSecret(req, 's', secret)).rejects.toThrow('limit');
    secrets.existsBy.mockResolvedValue(true);
    delete process.env.AERYTH_SANDBOX_SECRET_KEY;
    await expect(controller.setSecret(req, 's', secret)).rejects.toThrow('not configured');
    const reserved = Object.assign(new SandboxSecretDto(), { name: 'AERYTH_GATEWAY_TOKEN', value: 'test' });
    expect(await validate(reserved)).toHaveLength(1);
  });

  it('requires an alias for gateway runs, scopes credentials, and revokes them on completion', async () => {
    const { controller, environments, runs, gateway } = setup();
    environments.findOneBy.mockResolvedValue(online);
    await expect(controller.start(req, 's', start)).rejects.toThrow('alias');
    send.mockResolvedValueOnce(new Response(null, { status: 202 })).mockResolvedValueOnce(Response.json(terminal));
    const result = await controller.start(req, 's', { ...start, routeAlias: 'review' });
    expect(result).not.toHaveProperty('gatewayKeyId');
    expect(gateway.createKey).toHaveBeenCalledWith({ orgId: 'org', actorId: 'owner' }, 'Sandbox review', { routeAlias: 'review', expiresAt: expect.any(Date) });
    expect(runs.update).toHaveBeenCalledWith('r', { gatewayKeyId: 'temporary' });
    expect(JSON.parse(String(send.mock.calls[0][1]?.body)).variables).toEqual({ AERYTH_GATEWAY_TOKEN: 'mock-token', AERYTH_GATEWAY_MODEL: 'review' });
    runs.find.mockResolvedValue([{ ...run, gatewayKeyId: 'temporary' }]);
    expect(await controller.history(req, 's')).toEqual([expect.objectContaining(terminal)]);
    expect(gateway.revokeKey).toHaveBeenCalledWith('org', 'temporary');
    expect(runs.update).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'r' }), expect.objectContaining(terminal));
  });

  it('rejects concurrent starts, including races caught by the partial unique index', async () => {
    const { controller, runs } = setup();
    runs.findOneBy.mockResolvedValueOnce(run);
    send.mockResolvedValueOnce(Response.json({ state: 'running', output: '' }));
    await expect(controller.start(req, 's', start)).rejects.toThrow('active run');
    runs.save.mockRejectedValueOnce({ code: '23505' });
    await expect(controller.start(req, 's', start)).rejects.toThrow('active run');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('fails closed and revokes the ephemeral key when the runner is at capacity', async () => {
    const { controller, runs, environments, gateway } = setup();
    environments.findOneBy.mockResolvedValue(online);
    send.mockResolvedValueOnce(new Response(null, { status: 429 }));
    await expect(controller.start(req, 's', { ...start, routeAlias: 'review' })).rejects.toThrow('capacity');
    expect(gateway.revokeKey).toHaveBeenCalledWith('org', 'temporary');
    expect(runs.update).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ state: 'failed' }));
  });

  it('stops active work and revokes access even when the runner is still reporting running', async () => {
    const { controller, runs, gateway } = setup();
    await expect(controller.stop(req, 's')).rejects.toThrow('no active run');
    runs.findOneBy.mockResolvedValue({ ...run, gatewayKeyId: 'temporary' });
    send.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(controller.stop(req, 's')).rejects.toThrow('could not stop');
    send.mockResolvedValueOnce(new Response(null, { status: 204 })).mockResolvedValueOnce(Response.json({ state: 'running', output: '' }));
    await controller.stop(req, 's');
    expect(send.mock.calls[1][1]?.method).toBe('DELETE');
    expect(gateway.revokeKey).toHaveBeenCalledWith('org', 'temporary');
  });

  it('handles temporary outages, missing jobs after the grace period and unconfigured runners', async () => {
    const { controller, runs } = setup();
    runs.find.mockResolvedValue([{ ...run, ...terminal }, { ...run, createdAt: new Date(0) }, run]);
    send.mockResolvedValueOnce(new Response(null, { status: 404 })).mockRejectedValueOnce(new Error('offline'));
    expect((await controller.history(req, 's')).map(r => r.state)).toEqual(['completed', 'failed', 'starting']);
    send.mockRejectedValueOnce(new Error('unreachable'));
    await expect(controller.start(req, 's', start)).rejects.toThrow('unavailable');
    delete process.env.AERYTH_SANDBOX_RUNNER_TOKEN;
    await expect(controller.start(req, 's', start)).rejects.toThrow('not configured');
  });

  it('reconciles finished runs after the user leaves and cleans up the timer on shutdown', async () => {
    jest.useFakeTimers();
    const { service, runs, gateway } = setup();
    runs.find.mockResolvedValueOnce([{ ...run, gatewayKeyId: 'temporary' }]);
    send.mockResolvedValueOnce(Response.json(terminal));
    service.onModuleInit();
    await jest.advanceTimersByTimeAsync(10000);
    expect(gateway.revokeKey).toHaveBeenCalledWith('org', 'temporary');
    service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(5000);
    expect(runs.find).toHaveBeenCalledTimes(2);
  });
});
