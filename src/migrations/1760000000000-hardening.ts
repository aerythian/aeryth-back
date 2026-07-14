import { MigrationInterface, QueryRunner } from 'typeorm';

/** Production-safe schema changes for invitation, audit, and event idempotency. */
export class Hardening1760000000000 implements MigrationInterface {
  name = 'Hardening1760000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "usage_events" ADD COLUMN IF NOT EXISTS "eventRef" varchar(255)`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_usage_events_event_ref" ON "usage_events" ("eventRef") WHERE "eventRef" IS NOT NULL`);
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "invitations" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(), "accountId" uuid NOT NULL, "workspaceId" uuid,
      "email" varchar(255) NOT NULL, "role" varchar(20) NOT NULL, "tokenHash" varchar(64) NOT NULL,
      "expiresAt" timestamptz NOT NULL, "acceptedAt" timestamptz, "createdAt" timestamptz NOT NULL DEFAULT now())`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_invitations_token_hash" ON "invitations" ("tokenHash")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_invitations_account_email" ON "invitations" ("accountId", "email")`);
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "raw_prompt_accesses" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(), "orgId" uuid NOT NULL, "actorUserId" uuid NOT NULL,
      "action" varchar(20) NOT NULL, "eventRef" varchar(255), "createdAt" timestamptz NOT NULL DEFAULT now())`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_raw_prompt_access_org_created" ON "raw_prompt_accesses" ("orgId", "createdAt")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_raw_prompt_access_ref_created" ON "raw_prompt_accesses" ("eventRef", "createdAt")`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "raw_prompt_accesses"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "invitations"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_usage_events_event_ref"`);
    await queryRunner.query(`ALTER TABLE "usage_events" DROP COLUMN IF EXISTS "eventRef"`);
  }
}
