import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { GatewayConnectors } from '../../src/gateway/gateway-connectors';
import { GatewayController, InferenceController } from '../../src/gateway/gateway.controller';
import { GatewayService } from '../../src/gateway/gateway.service';
import { usageFrom } from '../../src/gateway/gateway-stream';

const actor = { actorId: 'owner', orgId: 'org' };
const req = { user: { userId: 'owner', orgId: 'org' }, get: jest.fn() } as any;
const local = { id: 'local', label: 'Local', baseUrl: 'http://local.test/v1/', region: 'eu', private: true, streamUsage: true };
const hosted = { connector: 'openai', model: 'remote' };
const fallback = { connector: 'local', model: 'small' };
const route = { alias: 'review', euOnly: false, privateOnly: false, targets: [hosted, fallback], createdAt: new Date() };
const body = { model: route.alias, messages: [{ role: 'user', content: 'hello' }] };
const answer = { choices: [], usage: { prompt_tokens: 4, completion_tokens: 2 } };
const unrestricted = { privateOnly: false, euOnly: false };
function response() {
  return Object.assign(new EventEmitter(), {
    status: jest.fn().mockReturnThis(), json: jest.fn(), set: jest.fn().mockReturnThis(), setHeader: jest.fn(),
    flushHeaders() { Object.assign(this, { headersSent: true }); }, write: jest.fn().mockReturnValue(true), end: jest.fn(),
  }) as any;
}
function setup() {
  const routes = {
    find: jest.fn().mockResolvedValue([route]), findBy: jest.fn().mockResolvedValue([route]),
    findOneBy: jest.fn().mockResolvedValue(route), findOneByOrFail: jest.fn().mockResolvedValue(route),
    upsert: jest.fn(), existsBy: jest.fn().mockResolvedValue(true), delete: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const keys = {
    find: jest.fn().mockResolvedValue([]), findOneBy: jest.fn().mockResolvedValue({ ...actor, routeAlias: 'review', expiresAt: null }),
    update: jest.fn().mockResolvedValue({ affected: 1 }), create: jest.fn((v) => v), save: jest.fn(async (v) => ({ ...v, id: 'key' })),
  };
  const events = { insert: jest.fn(), createQueryBuilder: jest.fn() };
  const analytics = { recordUsage: jest.fn() };
  const service = new GatewayService(routes as any, keys as any, events as any, new GatewayConnectors(), analytics as any);
  return { routes, keys, events, analytics, service, admin: new GatewayController(service), api: new InferenceController(service) };
}

describe('Inference gateway', () => {
  const originalFetch = global.fetch;
  const send = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
  beforeEach(() => {
    global.fetch = send.mockReset();
    jest.replaceProperty(process, 'env', { ...process.env, AERYTH_GATEWAY_CONNECTORS: JSON.stringify([local]), OPENAI_API_KEY: 'test' });
    req.get.mockReset();
  });
  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('limits connector configuration to validated server settings and never exposes provider credentials', async () => {
    expect(new GatewayConnectors().get('missing')).toBeUndefined();
    expect(new GatewayConnectors().get('local')?.baseUrl).toBe('http://local.test/v1');
    const { admin, service, keys } = setup();
    expect(() => service.actor({ orgId: null } as any)).toThrow('organization');
    const config = await admin.configuration(req);
    expect(config.connectors.find((c) => c.id === 'openai')).toEqual({ id: 'openai', label: 'OpenAI', region: 'global', private: false, keyEnv: 'OPENAI_API_KEY', ready: true });
    expect(keys.find).toHaveBeenCalledWith(expect.objectContaining({ where: { orgId: 'org', temporary: false } }));
    for (const invalid of [{}, [null], [local, local], [{ ...local, private: false }], [{ ...local, keyEnv: 'invalid' }]]) {
      process.env.AERYTH_GATEWAY_CONNECTORS = JSON.stringify(invalid);
      expect(() => new GatewayConnectors()).toThrow();
    }
  });

  it('scopes route updates and removal to the authenticated organization', async () => {
    const { admin, routes } = setup();
    await admin.saveRoute(req, route);
    expect(routes.upsert).toHaveBeenCalledWith(expect.objectContaining({ orgId: 'org', targets: route.targets }), ['orgId', 'alias']);
    await expect(admin.saveRoute(req, { ...route, targets: [hosted, hosted] })).rejects.toThrow('differ');
    await expect(admin.saveRoute(req, { ...route, targets: [{ ...hosted, connector: 'no-such' }] })).rejects.toThrow('configured');
    await admin.removeRoute(req, 'review');
    expect(routes.delete).toHaveBeenCalledWith({ orgId: 'org', alias: 'review' });
    routes.delete.mockResolvedValue({ affected: 0 });
    await expect(admin.removeRoute(req, 'missing')).rejects.toThrow('not found');
  });

  it('stores hashes only, checks expiry and revocation, and restricts run credentials to their route', async () => {
    const { admin, api, service, keys, routes } = setup();
    const { secret } = await admin.createKey(req, { label: 'CLI' });
    const secretHash = createHash('sha256').update(secret).digest('hex');
    expect(keys.create.mock.calls[0][0]).toMatchObject({ ...actor, secretHash, temporary: false });
    expect(JSON.stringify(keys.create.mock.calls)).not.toContain(secret);
    req.get.mockReturnValue(`Bearer ${secret}`);
    const res = response();
    await api.models(req, res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ id: 'review' })] }));
    expect(keys.findOneBy).toHaveBeenCalledWith({ secretHash, revokedAt: expect.anything() });
    expect(routes.findBy).toHaveBeenCalledWith({ orgId: 'org', alias: 'review' });
    await service.models(actor);
    expect(routes.findBy).toHaveBeenLastCalledWith({ orgId: 'org' });
    const run = { routeAlias: 'review', expiresAt: new Date(Date.now() + 10000) };
    await service.createKey(actor, 'run', run);
    expect(keys.create).toHaveBeenLastCalledWith(expect.objectContaining({ ...run, temporary: true }));
    routes.existsBy.mockResolvedValue(false);
    await expect(service.createKey(actor, 'run', run)).rejects.toThrow('not found');
    await expect(service.complete({ ...actor, routeAlias: 'other' }, body, unrestricted, res)).rejects.toThrow('not found');
    await admin.revokeKey(req, 'key');
    expect(keys.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'key', orgId: 'org' }), { revokedAt: expect.any(Date) });
    keys.update.mockResolvedValue({ affected: 0 });
    await expect(admin.revokeKey(req, 'key')).rejects.toThrow('not found');
    keys.findOneBy.mockResolvedValue({ expiresAt: new Date(0) });
    await api.models(req, res);
    expect(res.status).toHaveBeenCalledWith(401);
    req.get.mockReturnValue(undefined);
    await api.chat(req, body, res);
    expect(res.json).toHaveBeenLastCalledWith({ error: expect.objectContaining({ type: 'authentication_error' }) });
  });

  it('rejects invalid input and unsupported requirements before dispatch', async () => {
    const { admin, service } = setup();
    const res = response();
    req.get.mockReturnValue('invalid');
    expect(() => admin.test(req, body, res)).toThrow('Unsupported');
    const messages = (content: unknown) => [{ role: 'user', content }];
    for (const invalid of [{ model: '' }, { messages: [] }, { stream: 1 }, { messages: [{}] }, { messages: messages(0) }, { messages: messages([{ type: 'unknown' }]) }]) {
      await expect(service.complete(actor, { ...body, ...invalid }, unrestricted, res)).rejects.toThrow();
    }
    expect(usageFrom({ usage: { prompt_tokens: -1, completion_tokens: 1.5 } })).toEqual({ tokensIn: null, tokensOut: null });
  });

  it('blocks disallowed destinations without dispatch or usage metering', async () => {
    const { routes, events, analytics, admin } = setup();
    routes.findOneBy.mockResolvedValue({ ...route, targets: [hosted] });
    send.mockRejectedValue(new Error('unexpected dispatch'));
    req.get.mockImplementation((h: string) => h === 'x-aeryth-sensitivity' ? 'sensitive' : undefined);
    const res = response();
    await admin.test(req, body, res);
    expect(send).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(events.insert).toHaveBeenCalledWith(expect.objectContaining({ ...actor, outcome: 'blocked', connector: null, status: 403 }));
    expect(analytics.recordUsage).not.toHaveBeenCalled();
  });

  it('reroutes to an eligible destination and meters actual tokens without retaining prompt content', async () => {
    const { api, events, analytics } = setup();
    req.get.mockImplementation((h: string) => ({ authorization: `Bearer aeryth_gw_${'a'.repeat(64)}`, 'x-aeryth-residency': 'eu' })[h]);
    send.mockResolvedValue(Response.json(answer));
    const res = response();
    const content = [{ type: 'text', text: 'private text' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }, { type: 'input_audio', input_audio: { format: 'wav', data: 'AA==' } }];
    await api.chat(req, { ...body, messages: [{ role: 'user', content }] }, res);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe('http://local.test/v1/chat/completions');
    expect(JSON.parse(String(send.mock.calls[0][1]?.body)).model).toBe('small');
    expect(res.json).toHaveBeenCalledWith(answer);
    expect(events.insert).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'rerouted', tokensIn: 4, tokensOut: 2 }));
    expect(analytics.recordUsage).toHaveBeenCalledWith(expect.objectContaining({ provider: 'local', model: 'small', tokensIn: 4 }), 'org', 'owner');
    expect(JSON.stringify([events.insert.mock.calls, analytics.recordUsage.mock.calls])).not.toContain('private text');
  });

  it('retries transient failures but not upstream authentication failures', async () => {
    const { service, events } = setup();
    send.mockResolvedValueOnce(new Response('', { status: 429 })).mockResolvedValueOnce(Response.json(answer));
    await service.complete(actor, body, unrestricted, response());
    expect(send).toHaveBeenCalledTimes(2);
    expect(events.insert).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'rerouted' }));
    send.mockResolvedValueOnce(new Response('', { status: 401 }));
    await service.complete(actor, body, unrestricted, response());
    expect(send).toHaveBeenCalledTimes(3);
    expect(events.insert).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'failed', status: 502 }));
    send.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json({}));
    await service.complete(actor, body, unrestricted, response());
    expect(events.insert).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'failed', status: 502 }));
  });

  it('streams SSE bytes and extracts usage without failing on malformed metrics', async () => {
    const { service, events } = setup();
    const data = `data: {"usage":bad}\n\ndata: ${JSON.stringify(answer)}\n\ndata: [DONE]\n`;
    send.mockResolvedValue(new Response(data, { headers: { 'content-type': 'text/event-stream' } }));
    const res = response();
    await service.complete(actor, { ...body, stream: true }, unrestricted, res);
    expect(JSON.parse(String(send.mock.calls[0][1]?.body)).stream_options.include_usage).toBe(true);
    expect(Buffer.from(res.write.mock.calls[0][0]).toString()).toBe(data);
    expect(res.end).toHaveBeenCalled();
    expect(events.insert).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'allowed', tokensIn: 4, tokensOut: 2 }));
  });

  it('clamps the reporting window, fills missing dates, and scopes every activity query', async () => {
    const { admin, events } = setup();
    const today = new Date().toISOString().slice(0, 10);
    const qb: any = { getRawOne: async () => ({ requests: 2 }), getRawMany: jest.fn().mockResolvedValueOnce([{ day: today, outcome: 'blocked', count: 2 }]).mockResolvedValueOnce([]), getMany: async () => [] };
    for (const method of ['where', 'select', 'addSelect', 'andWhere', 'groupBy', 'orderBy', 'limit', 'take']) qb[method] = jest.fn().mockReturnValue(qb);
    events.createQueryBuilder.mockReturnValue(qb);
    const activity = await admin.activity(req, '99');
    expect(activity.daily).toHaveLength(30);
    expect(activity.daily[29]).toMatchObject({ day: today, blocked: 2, allowed: 0 });
    expect(qb.where).toHaveBeenCalledTimes(4);
    for (const [, params] of qb.where.mock.calls) expect(params.orgId).toBe('org');
  });
});
