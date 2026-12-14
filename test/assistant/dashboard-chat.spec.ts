import { EventEmitter } from 'node:events';
import { AssistantService } from '../../src/assistant/assistant.service';
import { AssistantController } from '../../src/assistant/assistant.controller';
import { UserRole } from '../../src/entities/user.entity';

const admin = { userId: 'u', orgId: 'o', email: 'u@example.com', employeeId: null, role: UserRole.ADMIN };
const regular = { ...admin, role: UserRole.USER };
const row = { name: 'review', requests: 100, costUsd: 12, exceptions: 7, sensitive: 2 };
const report = { days: 7, totals: row, models: [row, { ...row, name: 'test', costUsd: 1 }], workspaces: [row], workloads: [row, row], domains: [row, row] };
function setup() {
  const analytics = {
    resolveSelfIds: jest.fn().mockResolvedValue(['member']),
    summary: jest.fn().mockResolvedValue({ eventCount: 1, totalCostUsd: 1, byModel: [{ model: 'local', costUsd: 1, count: 1 }] }),
    evaluateUsage: jest.fn().mockResolvedValue(report),
  };
  const events = { createQueryBuilder: () => ({ select() { return this; }, addSelect() { return this; }, where() { return this; }, getRawOne: async () => ({ min: null, max: null }) }) };
  const ai = { generateWithTools: jest.fn().mockRejectedValue(new Error('offline')) };
  const service = new AssistantService(ai as any, analytics as any, {} as any, {} as any, events as any, {} as any);
  return { analytics, ai, service, controller: new AssistantController(service) };
}

describe('Ryth dashboard chat', () => {
  afterEach(() => jest.restoreAllMocks());

  it('only reads the current member summary, including when there are no matching identities', async () => {
    const { controller, analytics, ai } = setup();
    const req = { user: regular } as any;
    expect((await controller.dashboardChat({ question: 'activity' }, req)).answer).toContain('local');
    expect(analytics.resolveSelfIds).toHaveBeenCalledWith('o', regular.email);
    expect(analytics.summary).toHaveBeenCalledWith('o', ['member']);
    analytics.resolveSelfIds.mockResolvedValue([]);
    analytics.summary.mockResolvedValue({ eventCount: 0, totalCostUsd: 0, byModel: [] });
    const result = await controller.dashboardChat({ question: 'Combien de requêtes ?' }, req);
    expect(result.answer).toContain('0 requêtes');
    expect(analytics.summary).toHaveBeenLastCalledWith('o', []);
    expect(analytics.evaluateUsage).not.toHaveBeenCalled();
    expect(ai.generateWithTools).not.toHaveBeenCalled();
  });

  it.each([
    ['cost', '$12.00'], ['sensitive', 'flagged requests'], ['policy', '7 policy exceptions'],
    ['team', 'review'], ['overview', '100 requests'], ['combien de requêtes', '100 requêtes'],
  ])('falls back to organization aggregates for %s', async (question, text) => {
    const { service, analytics } = setup();
    const result = await service.dashboardChat(admin, `${question} 7 days`, []);
    expect(result).toMatchObject({ source: 'analytics', answer: expect.stringContaining(text), contentSearchEnabled: false });
    expect(analytics.evaluateUsage).toHaveBeenCalledWith('o', 7, null);
  });

  it('limits the local bridge to the designated development user and sends only bounded aggregates', async () => {
    const { service, analytics } = setup();
    jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'development', AERYTH_DEMO_ACCOUNT_ID: 'o',
      AERYTH_DEMO_AGENT_USER_ID: 'u', AERYTH_DEMO_AGENT_URL: 'http://bridge.test', AERYTH_AGENT_BRIDGE_TOKEN: 'test' });
    const send = jest.spyOn(global, 'fetch').mockResolvedValueOnce(Response.json({ answer: 'ok' }));
    await service.chat({ ...admin, orgId: 'another' }, 'cost', []);
    expect(send).not.toHaveBeenCalled();
    expect(await service.chat(admin, 'cost', [{ role: 'user', content: 'a'.repeat(3000) }])).toMatchObject({ answer: 'ok', source: 'chatgpt' });
    const payload = JSON.parse(String(send.mock.calls[0][1]?.body));
    expect(payload.history[0].content).toHaveLength(2000);
    expect(payload.highestCostModels[0]).toEqual(row);
    expect(payload).not.toHaveProperty('email');
    const onDelta = jest.fn();
    const stream = { onDelta, signal: new AbortController().signal };
    send.mockResolvedValueOnce(new Response('{"delta":"hello"}\n{"answer":"hello!"}\n'));
    expect((await service.dashboardChat(admin, 'cost', [], stream)).answer).toBe('hello!');
    expect(onDelta).toHaveBeenCalledWith('hello');
    analytics.evaluateUsage.mockResolvedValue({ ...report, totals: { requests: 0 } });
    send.mockRejectedValueOnce(new Error('offline'));
    expect((await service.dashboardChat(admin, 'cost', [], stream)).answer).toContain('no observed traffic');
  });

  it('writes newline-delimited deltas and results, sanitizes errors, and releases close listeners', async () => {
    const { controller, service } = setup();
    const res = Object.assign(new EventEmitter(), { status: jest.fn().mockReturnThis(), set: jest.fn(), flushHeaders: jest.fn(), write: jest.fn(), end: jest.fn() });
    const run = () => controller.dashboardChatStream({ question: 'usage' }, { user: admin } as any, res as any);
    const chat = jest.spyOn(service, 'dashboardChat').mockImplementationOnce(async (_user, _q, _h, stream) => {
      stream!.onDelta('ok');
      return { answer: 'ok', source: 'analytics', toolCalls: [], contentSearchEnabled: false };
    });
    await run();
    expect(res.write.mock.calls[0][0]).toBe('{"delta":"ok"}\n');
    expect(JSON.parse(res.write.mock.calls[1][0]).result.answer).toBe('ok');
    chat.mockRejectedValueOnce(new Error('private details'));
    await run();
    expect(res.write).toHaveBeenLastCalledWith('{"error":true}\n');
    expect(res.listenerCount('close')).toBe(0);
    expect(res.end).toHaveBeenCalledTimes(2);
  });
});
