import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Attaches every usage measurement to a workspace.
 *
 * The workspace counter used to reach events through `members`: it missed machine keys
 * (no member) and members attached to no workspace, leaving the workspace stuck on
 * "waiting" while measurements were coming in. The workspace is now written onto the
 * event at ingestion time, from the key that sent it.
 */
export class UsageEventWorkspace1760000002000 implements MigrationInterface {
  name = 'UsageEventWorkspace1760000002000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "usage_events" ADD COLUMN IF NOT EXISTS "workspaceId" uuid`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_usage_events_workspace" ON "usage_events" ("workspaceId")`,
    );

    // Backfill of existing rows, most reliable source first.
    // 1. From the nominative key that sent the event: that is the origin workspace.
    //    (A member holding keys in two workspaces would be ambiguous — a case `createKey`
    //    does not allow, since it refuses a key for a member already attached elsewhere.)
    await queryRunner.query(`
      UPDATE "usage_events" e
         SET "workspaceId" = k."workspaceId"
        FROM "ingestion_keys" k
       WHERE e."workspaceId" IS NULL
         AND k."memberId" IS NOT NULL
         AND e."userId" = k."memberId"::text
    `);
    // 2. Otherwise from the member, when attached to a workspace (legacy channel).
    await queryRunner.query(`
      UPDATE "usage_events" e
         SET "workspaceId" = m."workspaceId"
        FROM "members" m
       WHERE e."workspaceId" IS NULL
         AND m."workspaceId" IS NOT NULL
         AND e."userId" = m."id"::text
    `);
    // Older machine-key events stay without a workspace: their `userId`
    // (`member:<account>`) names an account, not a workspace. Nothing to guess from.
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_usage_events_workspace"`);
    await queryRunner.query(`ALTER TABLE "usage_events" DROP COLUMN IF EXISTS "workspaceId"`);
  }
}
