import { MigrationInterface, QueryRunner } from 'typeorm';

/** Production-safe schema changes for invitation, audit, and event idempotency. */
export class Hardening1760000000000 implements MigrationInterface {
  name = 'Hardening1760000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "identifier" varchar(63)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_4ab221da872e3a22c20258f3c8" ON "accounts" ("identifier")`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "tokenVersion" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "usage_events" ADD COLUMN IF NOT EXISTS "eventRef" varchar(255)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_8efc9319c7b36041843e91db0e" ON "usage_events" ("eventRef") WHERE "eventRef" IS NOT NULL`,
    );
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "invitations" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(), "accountId" uuid NOT NULL, "workspaceId" uuid,
      "email" varchar(255) NOT NULL, "role" varchar(20) NOT NULL, "tokenHash" varchar(64) NOT NULL,
      "expiresAt" timestamptz NOT NULL, "acceptedAt" timestamptz, "createdAt" timestamptz NOT NULL DEFAULT now())`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_a6eb6f2543de8a5a4c148b32a1" ON "invitations" ("tokenHash")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_78e661afb9a960a9af15061469" ON "invitations" ("accountId", "email")`,
    );
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "raw_prompt_accesses" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(), "orgId" uuid NOT NULL, "actorUserId" uuid NOT NULL,
      "action" varchar(20) NOT NULL, "eventRef" varchar(255), "createdAt" timestamptz NOT NULL DEFAULT now())`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_8f38444fdc145bb94081027fce" ON "raw_prompt_accesses" ("orgId", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_5481eda9f34ae1c547267e5f2e" ON "raw_prompt_accesses" ("eventRef", "createdAt")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "raw_prompt_accesses"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "invitations"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_8efc9319c7b36041843e91db0e"`,
    );
    await queryRunner.query(
      `ALTER TABLE "usage_events" DROP COLUMN IF EXISTS "eventRef"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN IF EXISTS "tokenVersion"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_4ab221da872e3a22c20258f3c8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "accounts" DROP COLUMN IF EXISTS "identifier"`,
    );
  }
}
