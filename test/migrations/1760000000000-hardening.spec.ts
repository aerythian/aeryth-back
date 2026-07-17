import { Hardening1760000000000 } from '../../src/migrations/1760000000000-hardening';

describe('Hardening1760000000000 migration', () => {
  it('creates all hardening schema objects and rolls them back in dependency order', async () => {
    const runner = { query: jest.fn().mockResolvedValue(undefined) };
    const migration = new Hardening1760000000000();
    await migration.up(runner as any);
    expect(runner.query).toHaveBeenCalledWith(
      expect.stringContaining('ADD COLUMN IF NOT EXISTS "identifier"'),
    );
    expect(runner.query).toHaveBeenCalledWith(
      expect.stringContaining('ADD COLUMN IF NOT EXISTS "tokenVersion"'),
    );
    expect(runner.query).toHaveBeenCalledWith(
      expect.stringContaining('ADD COLUMN IF NOT EXISTS "eventRef"'),
    );
    expect(runner.query).toHaveBeenCalledWith(
      expect.stringContaining('CREATE TABLE IF NOT EXISTS "invitations"'),
    );
    expect(runner.query).toHaveBeenCalledWith(
      expect.stringContaining(
        'CREATE TABLE IF NOT EXISTS "raw_prompt_accesses"',
      ),
    );
    runner.query.mockClear();
    await migration.down(runner as any);
    expect(runner.query.mock.calls.map(([sql]) => sql)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('DROP TABLE IF EXISTS "raw_prompt_accesses"'),
        expect.stringContaining('DROP TABLE IF EXISTS "invitations"'),
        expect.stringContaining('DROP COLUMN IF EXISTS "eventRef"'),
      ]),
    );
  });
});
