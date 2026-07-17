import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Idempotent baseline for databases that predate migration tracking.
 *
 * Existing installations were originally created with TypeORM synchronization,
 * so every statement is additive and leaves an existing schema untouched. A
 * fresh production database can run this migration before later migrations.
 */
export class InitialSchema1759999999000 implements MigrationInterface {
  name = 'InitialSchema1759999999000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`DO $$ BEGIN
      CREATE TYPE "users_role_enum" AS ENUM ('user', 'admin', 'dpo');
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$`);

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "accounts" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "name" varchar(255) NOT NULL,
      "plan" varchar(20) NOT NULL DEFAULT 'free',
      "createdAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "users" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "email" varchar(255) NOT NULL,
      "password" varchar(255) NOT NULL,
      "firstName" varchar(50),
      "lastName" varchar(50),
      "employeeId" varchar(100),
      "orgId" uuid,
      "department" varchar(100),
      "position" varchar(100),
      "metadata" jsonb,
      "role" "users_role_enum" NOT NULL DEFAULT 'user',
      "createdAt" timestamp NOT NULL DEFAULT now(),
      "updatedAt" timestamp NOT NULL DEFAULT now(),
      CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"),
      CONSTRAINT "UQ_a7191f881489123fab6c8e52738" UNIQUE ("employeeId")
    )`);

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "workspaces" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "accountId" uuid NOT NULL,
      "name" varchar(255) NOT NULL,
      "createdAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_dd8e2b30e647c5d6556ea50380" ON "workspaces" ("accountId")`,
    );

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "members" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "accountId" uuid NOT NULL,
      "workspaceId" uuid,
      "email" varchar(255) NOT NULL,
      "role" varchar(20) NOT NULL DEFAULT 'member',
      "createdAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_5f7fdf59d49d16038b52f3b23b" ON "members" ("accountId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_cbf38a59fecb2b989290361d17" ON "members" ("workspaceId")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_f20114e6bf0273d266a8e70cdf" ON "members" ("accountId", "email")`,
    );

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "ingestion_keys" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "workspaceId" uuid NOT NULL,
      "accountId" uuid NOT NULL,
      "memberId" uuid,
      "label" varchar(255) NOT NULL,
      "secretHash" varchar(64) NOT NULL,
      "revokedAt" timestamptz,
      "createdAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_765241d84aaad27a8fffd77755" ON "ingestion_keys" ("workspaceId")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_4bda56a0ad2469c8e0759d69d3" ON "ingestion_keys" ("secretHash")`,
    );

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "usage_events" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "orgId" uuid,
      "userId" varchar(255),
      "apiKeyId" uuid,
      "appSource" varchar(255),
      "provider" varchar(50),
      "toolStatus" varchar(20) NOT NULL DEFAULT 'approved',
      "model" varchar(100),
      "tokensIn" integer,
      "tokensOut" integer,
      "costUsd" numeric(12,6) NOT NULL DEFAULT 0,
      "co2g" numeric(10,4),
      "latencyMs" integer,
      "host" varchar(255) NOT NULL,
      "classification" varchar(20),
      "riskLevel" varchar(10),
      "sensitivityScore" integer,
      "riskCategories" jsonb,
      "ts" timestamptz NOT NULL,
      "createdAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_b13154d90d2f14627f16984770" ON "usage_events" ("userId", "ts")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_53d4c6e1f12bac06004b43d62b" ON "usage_events" ("provider", "ts")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_29767b521ce4274b3c743a0ce4" ON "usage_events" ("apiKeyId")`,
    );

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "raw_prompts" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "eventRef" varchar(255) NOT NULL,
      "userId" varchar(255),
      "apiKeyId" uuid,
      "provider" varchar(50),
      "ciphertext" text NOT NULL,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "purgeAfter" timestamptz NOT NULL
    )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_86f5ed176c2f4e1eae463270ec" ON "raw_prompts" ("userId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_b8e3d3c405b12f87575dc01677" ON "raw_prompts" ("eventRef")`,
    );

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "processing_policies" (
      "scope" varchar(100) PRIMARY KEY,
      "mode" varchar(10) NOT NULL DEFAULT 'rgpd',
      "legalBasis" varchar(255),
      "dpiaRef" varchar(255),
      "cseInformed" boolean NOT NULL DEFAULT false,
      "updatedBy" varchar(255),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )`);

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "api_keys" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "userId" varchar(255) NOT NULL,
      "employeeId" varchar(100),
      "orgId" uuid,
      "provider" varchar(50) NOT NULL DEFAULT 'openrouter',
      "source" varchar(20) NOT NULL DEFAULT 'byok',
      "name" varchar(255) NOT NULL,
      "keyHash" varchar(255),
      "ciphertext" text NOT NULL,
      "limitUsd" numeric(12,6),
      "disabled" boolean NOT NULL DEFAULT false,
      "createdBy" varchar(255),
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "UQ_df3b25181df0b4b59bd93f16e10" UNIQUE ("keyHash")
    )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_6c2e267ae764a9413b863a2934" ON "api_keys" ("userId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_420603e62995d0d92129403861" ON "api_keys" ("employeeId")`,
    );

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "devices" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "ip" varchar(64) NOT NULL,
      "userId" varchar(255) NOT NULL,
      "hostname" varchar(255),
      "org" varchar(255),
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_8a8223ff11ccbc967ca8a827c0" ON "devices" ("ip")`,
    );

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "key_identities" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "keySha256" varchar(64) NOT NULL,
      "userId" varchar(255) NOT NULL,
      "org" varchar(255),
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_203ffe778e6b77433965c363fb" ON "key_identities" ("keySha256")`,
    );

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "ai_providers" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "providerId" varchar(100) NOT NULL,
      "displayName" varchar(120) NOT NULL,
      "kind" varchar(20) NOT NULL DEFAULT 'api',
      "hosts" text NOT NULL,
      "approved" boolean NOT NULL DEFAULT true,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_0c8b4cbb39a94ad2c5902aa162" ON "ai_providers" ("providerId")`,
    );

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "ai_models" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "name" varchar(150) NOT NULL,
      "providerId" varchar(100),
      "approved" boolean NOT NULL DEFAULT true,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_719d11d1d76f928bed1fe538cc" ON "ai_models" ("providerId", "name")`,
    );

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "model_pricing" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "model" varchar(150) NOT NULL,
      "openrouterId" varchar(200),
      "priceIn" numeric(16,12) NOT NULL DEFAULT 0,
      "priceOut" numeric(16,12) NOT NULL DEFAULT 0,
      "co2Per1k" numeric(8,3) NOT NULL DEFAULT '2.5',
      "source" varchar(20) NOT NULL DEFAULT 'openrouter',
      "syncedAt" timestamptz,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_6edce80f662a23e3e95146ba56" ON "model_pricing" ("model")`,
    );
  }

  async down(_queryRunner: QueryRunner): Promise<void> {
    // Intentionally non-destructive: this baseline may be adopted by an
    // existing synchronized database and must never drop pre-existing data.
  }
}
