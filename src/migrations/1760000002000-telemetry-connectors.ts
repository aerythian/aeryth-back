import { MigrationInterface, QueryRunner } from 'typeorm';

/** Tenant-scoped outbound OTLP connectors and a durable delivery outbox. */
export class TelemetryConnectors1760000002000 implements MigrationInterface {
  name = 'TelemetryConnectors1760000002000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "telemetry_connectors" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "orgId" uuid NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
      "name" varchar(120) NOT NULL,
      "type" varchar(40) NOT NULL DEFAULT 'otlp_http',
      "endpoint" varchar(2048) NOT NULL,
      "encryptedHeaders" text,
      "signals" jsonb NOT NULL DEFAULT '["logs","metrics"]'::jsonb,
      "enabled" boolean NOT NULL DEFAULT true,
      "lastSuccessAt" timestamptz,
      "lastFailureAt" timestamptz,
      "lastError" varchar(500),
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_telemetry_connectors_org_enabled" ON "telemetry_connectors" ("orgId", "enabled")`);
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "telemetry_deliveries" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "connectorId" uuid NOT NULL REFERENCES "telemetry_connectors"("id") ON DELETE CASCADE,
      "orgId" uuid NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
      "sourceEventId" uuid NOT NULL REFERENCES "usage_events"("id") ON DELETE CASCADE,
      "eventType" varchar(100) NOT NULL,
      "schemaVersion" integer NOT NULL DEFAULT 1,
      "payload" jsonb NOT NULL,
      "status" varchar(20) NOT NULL DEFAULT 'pending',
      "attempts" integer NOT NULL DEFAULT 0,
      "nextAttemptAt" timestamptz NOT NULL DEFAULT now(),
      "lockedAt" timestamptz,
      "lockToken" uuid,
      "deliveredAt" timestamptz,
      "lastError" varchar(1000),
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "UQ_telemetry_delivery_source" UNIQUE ("connectorId", "sourceEventId", "eventType")
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_telemetry_deliveries_pending" ON "telemetry_deliveries" ("status", "nextAttemptAt")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_telemetry_deliveries_connector_pending" ON "telemetry_deliveries" ("connectorId", "status", "nextAttemptAt")`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "telemetry_deliveries"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "telemetry_connectors"`);
  }
}
