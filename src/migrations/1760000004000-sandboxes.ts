import { MigrationInterface, QueryRunner } from 'typeorm';

export class Sandboxes1760000004000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "sandbox_environments" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "orgId" uuid NOT NULL,
      "ownerId" uuid NOT NULL,
      "name" varchar(32) NOT NULL,
      "runtime" varchar(12) NOT NULL,
      "config" jsonb NOT NULL,
      "createdAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(`CREATE UNIQUE INDEX "IDX_sandbox_owner_name" ON "sandbox_environments" ("orgId", "ownerId", "name")`);
    await queryRunner.query(`CREATE TABLE "sandbox_secrets" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "sandboxId" uuid NOT NULL,
      "name" varchar(64) NOT NULL,
      "ciphertext" text NOT NULL
    )`);
    await queryRunner.query(`CREATE UNIQUE INDEX "IDX_sandbox_secret_name" ON "sandbox_secrets" ("sandboxId", "name")`);
    await queryRunner.query(`CREATE TABLE "sandbox_runs" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "sandboxId" uuid NOT NULL,
      "state" varchar(16) NOT NULL,
      "gatewayKeyId" uuid,
      "exitCode" integer,
      "output" text NOT NULL DEFAULT '',
      "finishedAt" timestamptz,
      "createdAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(`CREATE INDEX "IDX_sandbox_runs_date" ON "sandbox_runs" ("sandboxId", "createdAt")`);
    await queryRunner.query(`CREATE UNIQUE INDEX "IDX_sandbox_active_run" ON "sandbox_runs" ("sandboxId")
      WHERE "state" IN ('starting', 'running')`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "sandbox_runs"`);
    await queryRunner.query(`DROP TABLE "sandbox_secrets"`);
    await queryRunner.query(`DROP TABLE "sandbox_environments"`);
  }
}
