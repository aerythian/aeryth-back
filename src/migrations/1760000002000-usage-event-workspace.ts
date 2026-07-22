import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Rattache chaque mesure d'usage à une équipe (workspace).
 *
 * Avant, le compteur d'équipe remontait aux events par `members` : il ratait les clés
 * machine (aucun membre) et les membres non rattachés à une équipe, laissant l'équipe
 * en « en attente » alors que les mesures arrivaient. L'équipe est désormais écrite sur
 * l'event au moment de l'ingestion, depuis la clé qui l'a émis.
 */
export class UsageEventWorkspace1760000002000 implements MigrationInterface {
  name = 'UsageEventWorkspace1760000002000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "usage_events" ADD COLUMN IF NOT EXISTS "workspaceId" uuid`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_usage_events_workspace" ON "usage_events" ("workspaceId")`,
    );

    // Reprise de l'existant, du plus fiable au moins fiable.
    // 1. Par la clé nominative qui a émis l'event : c'est l'équipe d'origine.
    //    (Un membre porteur de clés dans deux équipes est ambigu — cas non prévu par
    //    `createKey`, qui refuse une clé pour un membre déjà rattaché ailleurs.)
    await queryRunner.query(`
      UPDATE "usage_events" e
         SET "workspaceId" = k."workspaceId"
        FROM "ingestion_keys" k
       WHERE e."workspaceId" IS NULL
         AND k."memberId" IS NOT NULL
         AND e."userId" = k."memberId"::text
    `);
    // 2. Sinon par le membre, quand il est rattaché à une équipe (canal historique).
    await queryRunner.query(`
      UPDATE "usage_events" e
         SET "workspaceId" = m."workspaceId"
        FROM "members" m
       WHERE e."workspaceId" IS NULL
         AND m."workspaceId" IS NOT NULL
         AND e."userId" = m."id"::text
    `);
    // Les events de clés machine antérieurs restent sans équipe : leur `userId`
    // (`member:<compte>`) ne désigne qu'un compte, pas une équipe. Rien à deviner.
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_usage_events_workspace"`);
    await queryRunner.query(`ALTER TABLE "usage_events" DROP COLUMN IF EXISTS "workspaceId"`);
  }
}
