import { VectorService } from '../../src/content/vector.service';
describe('VectorService tenant boundary', () => {
  it('returns no vectors without org scope and binds org/member filters in SQL', async () => {
    const ds = { query: jest.fn().mockResolvedValue([]) }; const service = new VectorService(ds as any);
    await expect(service.search([0.1], 5, null, null)).resolves.toEqual([]); expect(ds.query).not.toHaveBeenCalled();
    await service.search([0.1], 3, 'member-1', 'org-1');
    expect(ds.query).toHaveBeenCalledWith(expect.stringContaining('m."accountId" = $3'), ['[0.1]', 3, 'org-1', 'member:org-1', 'member-1']);
  });
  it('skips empty deletion and serializes vector upserts', async () => {
    const ds = { query: jest.fn().mockResolvedValue([]) }; const service = new VectorService(ds as any);
    await service.deleteByRefs([]); expect(ds.query).not.toHaveBeenCalled(); await service.upsertPromptVector({ eventRef: 'e1', userId: null, embedding: [0.1, 0.2] });
    expect(ds.query).toHaveBeenCalledWith(expect.stringContaining('ON CONFLICT'), ['e1', null, null, null, '[0.1,0.2]']);
  });
  it('initializes the pgvector schema, supports unfiltered search, and deletes references', async () => {
    const ds = { query: jest.fn().mockResolvedValue([]) }; const service = new VectorService(ds as any);
    await service.onModuleInit();
    await service.search([1], 2, null, 'org-1');
    await service.deleteByRefs(['e1']);
    expect(ds.query).toHaveBeenCalledWith(expect.stringContaining('CREATE EXTENSION IF NOT EXISTS vector'));
    expect(ds.query).toHaveBeenCalledWith(expect.stringContaining('LIMIT $2'), ['[1]', 2, 'org-1', 'member:org-1']);
    expect(ds.query).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM prompt_vectors'), [['e1']]);
  });
  it('contains vector schema initialization failures', async () => {
    const service = new VectorService({ query: jest.fn().mockRejectedValue(new Error('extension unavailable')) } as any);
    await expect(service.onModuleInit()).resolves.toBeUndefined();
  });
});
