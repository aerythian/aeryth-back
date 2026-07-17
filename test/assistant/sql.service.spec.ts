import { SqlService } from '../../src/assistant/sql.service';

describe('SqlService read-only guard', () => {
  it.each(['', 'DELETE FROM usage_events', 'SELECT 1; SELECT 2', 'SELECT pg_sleep(1)'])('rejects unsafe query %p before connecting', async (sql) => {
    const ds = { createQueryRunner: jest.fn() }; const service = new SqlService(ds as any);
    await expect(service.runReadOnly(sql)).rejects.toThrow(); expect(ds.createQueryRunner).not.toHaveBeenCalled();
  });
  it('runs one bounded read-only query and always rolls back/releases', async () => {
    const runner = { connect: jest.fn(), startTransaction: jest.fn(), query: jest.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockResolvedValueOnce([{ id: 1 }, { id: 2 }]), rollbackTransaction: jest.fn(), release: jest.fn() };
    const service = new SqlService({ createQueryRunner: jest.fn().mockReturnValue(runner) } as any);
    await expect(service.runReadOnly('SELECT * FROM usage_events', 1)).resolves.toEqual({ sql: 'SELECT * FROM usage_events LIMIT 1', rowCount: 2, rows: [{ id: 1 }] });
    expect(runner.query).toHaveBeenCalledWith('SET TRANSACTION READ ONLY'); expect(runner.rollbackTransaction).toHaveBeenCalled(); expect(runner.release).toHaveBeenCalled();
  });
});
