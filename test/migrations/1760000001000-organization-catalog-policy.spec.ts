import { OrganizationCatalogPolicy1760000001000 } from '../../src/migrations/1760000001000-organization-catalog-policy';

describe('OrganizationCatalogPolicy1760000001000 migration', () => {
  it('creates tenant policy tables with unique organization keys and drops them in reverse order', async () => {
    const runner = { query: jest.fn().mockResolvedValue(undefined) };
    const migration = new OrganizationCatalogPolicy1760000001000();

    await migration.up(runner as any);
    expect(runner.query).toHaveBeenCalledWith(
      expect.stringContaining(
        'CREATE TABLE IF NOT EXISTS "organization_provider_policies"',
      ),
    );
    expect(runner.query).toHaveBeenCalledWith(
      expect.stringContaining(
        'CREATE UNIQUE INDEX IF NOT EXISTS "IDX_org_provider_policy_unique"',
      ),
    );
    expect(runner.query).toHaveBeenCalledWith(
      expect.stringContaining(
        'CREATE TABLE IF NOT EXISTS "organization_model_policies"',
      ),
    );
    expect(runner.query).toHaveBeenCalledWith(
      expect.stringContaining(
        'CREATE UNIQUE INDEX IF NOT EXISTS "IDX_org_model_policy_unique"',
      ),
    );

    runner.query.mockClear();
    await migration.down(runner as any);
    expect(runner.query.mock.calls.map(([sql]) => sql)).toEqual([
      'DROP TABLE IF EXISTS "organization_model_policies"',
      'DROP TABLE IF EXISTS "organization_provider_policies"',
    ]);
  });
});
