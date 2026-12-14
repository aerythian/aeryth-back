import { MigrationInterface, QueryRunner } from 'typeorm';

export class Gateway1760000003000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "gateway_routes" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "orgId" uuid NOT NULL,
      "alias" varchar(64) NOT NULL,
      "targets" jsonb NOT NULL,
      "euOnly" boolean NOT NULL DEFAULT false,
      "privateOnly" boolean NOT NULL DEFAULT false,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(`CREATE UNIQUE INDEX "IDX_gateway_routes_org_alias" ON "gateway_routes" ("orgId", "alias")`);
    await queryRunner.query(`CREATE TABLE "gateway_access_keys" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "orgId" uuid NOT NULL,
      "actorId" varchar(255) NOT NULL,
      "label" varchar(80) NOT NULL,
      "prefix" varchar(18) NOT NULL,
      "secretHash" varchar(64) NOT NULL UNIQUE,
      "routeAlias" varchar(64),
      "temporary" boolean NOT NULL DEFAULT false,
      "expiresAt" timestamptz,
      "revokedAt" timestamptz,
      "createdAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(`CREATE INDEX "IDX_gateway_keys_org_date" ON "gateway_access_keys" ("orgId", "createdAt")`);
    await queryRunner.query(`CREATE TABLE "gateway_events" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "orgId" uuid NOT NULL,
      "actorId" varchar(255) NOT NULL,
      "alias" varchar(64) NOT NULL,
      "connector" varchar(48),
      "model" varchar(180),
      "outcome" varchar(16) NOT NULL,
      "status" integer NOT NULL,
      "latencyMs" integer NOT NULL,
      "tokensIn" integer,
      "tokensOut" integer,
      "createdAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(`CREATE INDEX "IDX_gateway_events_org_date" ON "gateway_events" ("orgId", "createdAt")`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "gateway_events"`);
    await queryRunner.query(`DROP TABLE "gateway_access_keys"`);
    await queryRunner.query(`DROP TABLE "gateway_routes"`);
  }
}
