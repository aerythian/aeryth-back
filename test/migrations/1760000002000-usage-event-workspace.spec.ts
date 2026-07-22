import { UsageEventWorkspace1760000002000 } from '../../src/migrations/1760000002000-usage-event-workspace';

describe('UsageEventWorkspace1760000002000 migration', () => {
  it('adds the workspace column, indexes it, and backfills key-first then member', async () => {
    const runner = { query: jest.fn().mockResolvedValue(undefined) };

    await new UsageEventWorkspace1760000002000().up(runner as any);
    const [add, index, byKey, byMember] = runner.query.mock.calls.map(([sql]: [string]) => sql);

    expect(add).toContain('ALTER TABLE "usage_events" ADD COLUMN IF NOT EXISTS "workspaceId" uuid');
    expect(index).toContain('CREATE INDEX IF NOT EXISTS "IDX_usage_events_workspace"');

    // The key comes first: it is what carries the workspace. The member is only a
    // fallback for the legacy channel, and only where the key could attach nothing.
    expect(byKey).toContain('"ingestion_keys" k');
    expect(byKey).toContain('e."workspaceId" IS NULL');
    expect(byMember).toContain('"members" m');
    expect(byMember).toContain('e."workspaceId" IS NULL');
  });

  it('reverses cleanly, index before column', async () => {
    const runner = { query: jest.fn().mockResolvedValue(undefined) };

    await new UsageEventWorkspace1760000002000().down(runner as any);

    expect(runner.query.mock.calls.map(([sql]: [string]) => sql)).toEqual([
      'DROP INDEX IF EXISTS "IDX_usage_events_workspace"',
      'ALTER TABLE "usage_events" DROP COLUMN IF EXISTS "workspaceId"',
    ]);
  });
});
