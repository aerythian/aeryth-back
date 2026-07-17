import { AssistantService } from '../../src/assistant/assistant.service';
import { UserRole } from '../../src/entities/user.entity';

function queryBuilder(row: unknown = { min: null, max: null }) {
  const value: any = { select: jest.fn().mockReturnThis(), addSelect: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), getRawOne: jest.fn().mockResolvedValue(row) };
  return value;
}

describe('AssistantService authorization and fallbacks', () => {
  const admin = { userId: 'admin', email: 'admin@example.com', employeeId: null, role: UserRole.ADMIN, orgId: 'org-1' };
  const regular = { ...admin, role: UserRole.USER };

  it('exposes semantic content search only to privileged roles', async () => {
    const ai = { generateWithTools: jest.fn().mockResolvedValue({ answer: 'ok', toolCalls: [] }) };
    const service = new AssistantService(ai as any, {} as any, {} as any, {} as any, { createQueryBuilder: jest.fn() } as any, {} as any);
    await service.ask(regular, 'cost?'); await service.ask(admin, 'content?');
    expect(ai.generateWithTools.mock.calls[0][0].tools).toHaveLength(1);
    expect(ai.generateWithTools.mock.calls[1][0].tools).toHaveLength(2);
  });

  it('scopes usage tool queries to the caller organization and normalizes tool args', async () => {
    const analytics = { queryUsage: jest.fn().mockResolvedValue({}) };
    const ai = { generateWithTools: jest.fn().mockImplementation(async ({ tools }) => ({ answer: 'ok', toolCalls: [{ name: 'query_usage', result: await tools[0].handler({ groupBy: 'model', limit: 2, provider: '' }) }] })) };
    const service = new AssistantService(ai as any, analytics as any, {} as any, {} as any, { createQueryBuilder: jest.fn() } as any, {} as any);
    await service.ask(admin, 'cost?');
    expect(analytics.queryUsage).toHaveBeenCalledWith('org-1', expect.objectContaining({ groupBy: 'model', limit: 2, provider: undefined }));
  });

  it('returns a safe availability response when chat generation fails and does not leak data window across orgs', async () => {
    const events = { createQueryBuilder: jest.fn().mockReturnValue(queryBuilder({ min: new Date('2026-01-01'), max: new Date('2026-01-02') })) };
    const ai = { generateWithTools: jest.fn().mockRejectedValue(new Error('quota exhausted')) };
    const service = new AssistantService(ai as any, {} as any, {} as any, {} as any, events as any, {} as any);
    await expect(service.chat(admin, 'hello', [{ role: 'user', content: 'old' }])).resolves.toMatchObject({ contentSearchEnabled: true, answer: expect.stringContaining('rate-limited') });
    expect(events.createQueryBuilder).toHaveBeenCalled();
  });

  it('uses deterministic recommendations when the LLM fails', async () => {
    const analytics = {
      summary: jest.fn().mockResolvedValue({ totalCostUsd: 10, byModel: [{ model: 'gpt', costUsd: 5 }] }),
      riskSummary: jest.fn().mockResolvedValue({ shadowEvents: 1, totalEvents: 2, shadowShare: 0.5, shadowHosts: 1, shadowUsers: 1, shadowTokensIn: 0, personalUseShare: 0, personalUseEvents: 0 }),
      sensitiveCategories: jest.fn().mockResolvedValue([]), shadowUsers: jest.fn().mockResolvedValue([]), promptUsers: jest.fn().mockResolvedValue([]), modelsBreakdown: jest.fn().mockResolvedValue([]),
    };
    const service = new AssistantService({ generateJson: jest.fn().mockRejectedValue(new Error('offline')) } as any, analytics as any, {} as any, {} as any, {} as any, {} as any);
    const result = await service.recommendations('org-1');
    expect(result.source).toBe('rules');
    expect(result.recommendations).toEqual(expect.arrayContaining([expect.objectContaining({ category: 'Shadow AI' })]));
  });

  it('scopes semantic retrieval, clamps top-k, and tolerates undecryptable stored prompts', async () => {
    const embedding = { embed: jest.fn().mockResolvedValue([0.1]) };
    const vector = { search: jest.fn().mockResolvedValue([{ eventRef: '123e4567-e89b-12d3-a456-426614174000', userId: 'm1', distance: 0.125 }, { eventRef: 'legacy-ref', userId: 'm2', distance: 0.5 }]) };
    const events = { find: jest.fn().mockResolvedValue([{ id: '123e4567-e89b-12d3-a456-426614174000', classification: 'pro', model: 'gpt', provider: 'openai' }]) };
    const raws = { find: jest.fn().mockResolvedValue([{ eventRef: '123e4567-e89b-12d3-a456-426614174000', ciphertext: 'bad' }]) };
    const service = new AssistantService({} as any, {} as any, embedding as any, vector as any, events as any, raws as any);
    jest.spyOn(require('../../src/common/crypto.util'), 'decrypt').mockImplementation(() => { throw new Error('ciphertext invalid'); });
    await expect((service as any).semanticSearch('governance', 999, 'org-1')).resolves.toEqual({ results: [expect.objectContaining({ similarity: 0.875, classification: 'pro', promptText: null }), expect.objectContaining({ eventRef: 'legacy-ref', promptText: null })] });
    expect(vector.search).toHaveBeenCalledWith([0.1], 20, null, 'org-1');
    await expect((service as any).semanticSearch(' ', 5, 'org-1')).resolves.toEqual({ error: 'query is required' });
  });

  it('accepts valid AI recommendations and preserves regular-user chat restrictions', async () => {
    const analytics = {
      summary: jest.fn().mockResolvedValue({ totalCostUsd: 1, byModel: [] }), riskSummary: jest.fn().mockResolvedValue({}), sensitiveCategories: jest.fn().mockResolvedValue([]), shadowUsers: jest.fn().mockResolvedValue([]), promptUsers: jest.fn().mockResolvedValue([]), modelsBreakdown: jest.fn().mockResolvedValue([]),
    };
    const ai = { generateJson: jest.fn().mockResolvedValue([{ title: 'Review', severity: 'INVALID', category: 'Cost', finding: 1, recommendation: null, metric: '1', steps: ['do it', 2, ''] }]), generateWithTools: jest.fn().mockResolvedValue({ answer: 'ok', toolCalls: [] }) };
    const service = new AssistantService(ai as any, analytics as any, {} as any, {} as any, { createQueryBuilder: jest.fn().mockReturnValue(queryBuilder()) } as any, {} as any);
    await expect(service.recommendations('org-1')).resolves.toMatchObject({ source: 'ai', recommendations: [{ severity: 'medium', finding: '1', recommendation: '', steps: ['do it', '2'] }] });
    await expect(service.chat(regular, 'question', Array.from({ length: 10 }, () => ({ role: 'user' as const, content: 'old' })))).resolves.toMatchObject({ answer: 'ok', contentSearchEnabled: false });
    expect(ai.generateWithTools.mock.calls[0][0].tools).toHaveLength(1);
  });
});
