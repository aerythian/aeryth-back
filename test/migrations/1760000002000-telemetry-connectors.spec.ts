import { TelemetryConnectors1760000002000 } from '../../src/migrations/1760000002000-telemetry-connectors';

describe('TelemetryConnectors1760000002000', () => {
  it('creates and removes connector/outbox tables with their delivery indexes', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    const migration = new TelemetryConnectors1760000002000();
    await migration.up({ query } as any);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('CREATE TABLE IF NOT EXISTS "telemetry_connectors"'));
    expect(query).toHaveBeenCalledWith(expect.stringContaining('CREATE TABLE IF NOT EXISTS "telemetry_deliveries"'));
    expect(query).toHaveBeenCalledWith(expect.stringContaining('"lockToken" uuid'));
    await migration.down({ query } as any);
    expect(query).toHaveBeenCalledWith('DROP TABLE IF EXISTS "telemetry_deliveries"');
    expect(query).toHaveBeenCalledWith('DROP TABLE IF EXISTS "telemetry_connectors"');
  });
});
