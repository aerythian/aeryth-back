import { MigrationInterface, QueryRunner } from 'typeorm';

/** Tenant-scoped provider/model approval overrides over the shared platform catalog. */
export class OrganizationCatalogPolicy1760000001000 implements MigrationInterface {
  name = 'OrganizationCatalogPolicy1760000001000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "organization_provider_policies" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "orgId" uuid NOT NULL,
      "providerId" varchar(100) NOT NULL,
      "approved" boolean NOT NULL,
      "updatedBy" uuid,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "FK_org_provider_policy_account" FOREIGN KEY ("orgId") REFERENCES "accounts"("id") ON DELETE CASCADE,
      CONSTRAINT "FK_org_provider_policy_provider" FOREIGN KEY ("providerId") REFERENCES "ai_providers"("providerId") ON DELETE CASCADE
    )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_org_provider_policy_unique" ON "organization_provider_policies" ("orgId", "providerId")`,
    );

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "organization_model_policies" (
      "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "orgId" uuid NOT NULL,
      "modelId" uuid NOT NULL,
      "approved" boolean NOT NULL,
      "updatedBy" uuid,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "FK_org_model_policy_account" FOREIGN KEY ("orgId") REFERENCES "accounts"("id") ON DELETE CASCADE,
      CONSTRAINT "FK_org_model_policy_model" FOREIGN KEY ("modelId") REFERENCES "ai_models"("id") ON DELETE CASCADE
    )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_org_model_policy_unique" ON "organization_model_policies" ("orgId", "modelId")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS "organization_model_policies"`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "organization_provider_policies"`,
    );
  }
}
