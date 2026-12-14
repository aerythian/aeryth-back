import { Gateway1760000003000 } from '../../src/migrations/1760000003000-gateway';

it('creates organization-scoped routes, hashed keys, and metadata-only events', async () => {
  const runner = { query: jest.fn() };
  const migration = new Gateway1760000003000();
  await migration.up(runner as any);
  const sql = runner.query.mock.calls.flat().join('\n');
  expect(sql).toContain('ON "gateway_routes" ("orgId", "alias")');
  expect(sql).toContain('"secretHash" varchar(64) NOT NULL UNIQUE');
  expect(sql).toContain('ON "gateway_events" ("orgId", "createdAt")');
  expect(sql).not.toMatch(/"(prompt|messages|secret)"/);
  runner.query.mockClear();
  await migration.down(runner as any);
  expect(runner.query.mock.calls.flat()).toEqual(['DROP TABLE "gateway_events"', 'DROP TABLE "gateway_access_keys"', 'DROP TABLE "gateway_routes"']);
});
