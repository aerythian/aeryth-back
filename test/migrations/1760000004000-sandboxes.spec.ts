import { Sandboxes1760000004000 } from '../../src/migrations/1760000004000-sandboxes';

it('enforces unique sandbox names per owner, scoped secrets and at most one active run', async () => {
  const runner = { query: jest.fn() };
  const migration = new Sandboxes1760000004000();
  await migration.up(runner as any);
  const sql = runner.query.mock.calls.flat().join('\n');
  expect(sql).toContain('ON "sandbox_environments" ("orgId", "ownerId", "name")');
  expect(sql).toContain('ON "sandbox_secrets" ("sandboxId", "name")');
  expect(sql).toMatch(/CREATE UNIQUE INDEX .* ON "sandbox_runs" \("sandboxId"\)\s+WHERE "state" IN \('starting', 'running'\)/);
  runner.query.mockClear();
  await migration.down(runner as any);
  expect(runner.query.mock.calls.flat()).toEqual(['DROP TABLE "sandbox_runs"', 'DROP TABLE "sandbox_secrets"', 'DROP TABLE "sandbox_environments"']);
});
