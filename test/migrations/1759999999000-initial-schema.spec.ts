import { InitialSchema1759999999000 } from '../../src/migrations/1759999999000-initial-schema';

describe('InitialSchema1759999999000 migration', () => {
  it('creates the complete pre-hardening schema idempotently', async () => {
    const runner = { query: jest.fn().mockResolvedValue(undefined) };
    const migration = new InitialSchema1759999999000();

    await migration.up(runner as any);

    const sql = runner.query.mock.calls
      .map(([statement]) => statement)
      .join('\n');
    for (const table of [
      'accounts',
      'users',
      'workspaces',
      'members',
      'ingestion_keys',
      'usage_events',
      'raw_prompts',
      'processing_policies',
      'api_keys',
      'devices',
      'key_identities',
      'ai_providers',
      'ai_models',
      'model_pricing',
    ]) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS "${table}"`);
    }
    expect(sql).toContain('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
  });

  it('never drops adopted legacy tables on rollback', async () => {
    const runner = { query: jest.fn().mockResolvedValue(undefined) };

    await new InitialSchema1759999999000().down(runner as any);

    expect(runner.query).not.toHaveBeenCalled();
  });
});
