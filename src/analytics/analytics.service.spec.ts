import { AnalyticsService } from './analytics.service';

describe('AnalyticsService.ingest', () => {
  const dto = { eventRef: 'proxy-event-1', userId: 'member-1', toolStatus: 'approved', host: 'api.example.com', ts: '2026-07-14T10:00:00.000Z' };

  it('returns an existing event for an idempotent event reference', async () => {
    const existing = { id: 'event-db-id', eventRef: dto.eventRef };
    const repo = { findOne: jest.fn().mockResolvedValue(existing), create: jest.fn(), save: jest.fn() } as any;
    const service = new AnalyticsService(repo, {} as any, {} as any, {} as any);

    await expect(service.ingest(dto)).resolves.toBe(existing);
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('stores the upstream reference so content classification can correlate it', async () => {
    const repo = { findOne: jest.fn().mockResolvedValue(null), create: jest.fn((value) => value), save: jest.fn(async (value) => ({ id: 'new-event', ...value })) } as any;
    const pricing = { computeCostUsd: jest.fn().mockReturnValue(0), computeCo2g: jest.fn().mockReturnValue(0) } as any;
    const service = new AnalyticsService(repo, { findOne: jest.fn().mockResolvedValue({ accountId: 'org-1' }) } as any, { resolveByHash: jest.fn() } as any, pricing);

    await expect(service.ingest(dto)).resolves.toMatchObject({ eventRef: dto.eventRef, orgId: 'org-1' });
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ eventRef: dto.eventRef }));
  });
});
