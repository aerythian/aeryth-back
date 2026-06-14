import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * Stockage vectoriel local via pgvector (remplace Pinecone cloud).
 * On y met UNIQUEMENT le vecteur + metadata légère (eventRef, userId, label).
 * Le texte brut reste dans raw_prompts (chiffré). Pattern index/source-of-truth (PRD §5).
 *
 * Gère la colonne vector en SQL brut (TypeORM ne type pas `vector` nativement).
 */
@Injectable()
export class VectorService implements OnModuleInit {
  private readonly logger = new Logger(VectorService.name);
  private readonly dim = Number(process.env.EMBEDDING_DIM ?? 768);

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /**
   * VectorService possède ENTIÈREMENT la table prompt_vectors (création idempotente en SQL brut).
   * Elle est volontairement EXCLUE des entités TypeORM: `synchronize` ne sait pas typer la colonne
   * `vector` et la droppait à chaque boot (→ perte de tous les embeddings). En la gérant ici, le
   * schéma survit aux redémarrages. Index HNSW (bonne précision sans tuning, vs ivfflat sur petit jeu).
   */
  async onModuleInit(): Promise<void> {
    try {
      await this.ds.query('CREATE EXTENSION IF NOT EXISTS vector');
      await this.ds.query(
        `CREATE TABLE IF NOT EXISTS prompt_vectors (
           "eventRef" varchar(255) PRIMARY KEY,
           "userId" varchar(255),
           "apiKeyId" uuid,
           label varchar(20),
           embedding vector(${this.dim}),
           "createdAt" timestamptz NOT NULL DEFAULT now()
         )`,
      );
      // Upgrade idempotent: table créée avant l'ajout d'apiKeyId.
      await this.ds.query(`ALTER TABLE prompt_vectors ADD COLUMN IF NOT EXISTS "apiKeyId" uuid`);
      await this.ds.query(
        `CREATE INDEX IF NOT EXISTS prompt_vectors_user_idx ON prompt_vectors ("userId")`,
      );
      await this.ds.query(
        `CREATE INDEX IF NOT EXISTS prompt_vectors_embedding_idx
         ON prompt_vectors USING hnsw (embedding vector_cosine_ops)`,
      );
      this.logger.log(`pgvector prêt (dim=${this.dim}, table auto-gérée hors synchronize)`);
    } catch (err) {
      this.logger.warn(`pgvector init échouée: ${(err as Error).message}`);
    }
  }

  /** Upsert d'un vecteur. */
  async upsertPromptVector(args: {
    eventRef: string;
    userId: string | null;
    apiKeyId?: string | null;
    embedding: number[];
    label?: string;
  }): Promise<boolean> {
    const vec = `[${args.embedding.join(',')}]`;
    await this.ds.query(
      `INSERT INTO prompt_vectors ("eventRef", "userId", "apiKeyId", label, embedding, "createdAt")
       VALUES ($1, $2, $3, $4, $5::vector, now())
       ON CONFLICT ("eventRef") DO UPDATE SET embedding = EXCLUDED.embedding, label = EXCLUDED.label, "apiKeyId" = EXCLUDED."apiKeyId"`,
      [args.eventRef, args.userId, args.apiKeyId ?? null, args.label ?? null, vec],
    );
    return true;
  }

  /**
   * Recherche les k prompts les plus proches (similarité cosinus). Pour reformulations/RAG.
   * `orgId` REQUIS pour le cloisonnement multi-tenant. Le lien vecteur→org passe par
   * `prompt_vectors."userId"` (= memberId, comme l'attribution des events) :
   *   - clé nominative  : userId = members.id      → members.accountId = org
   *   - clé machine     : userId = "member:<orgId>"→ org directe
   * Tout vecteur non rattaché (IP brute, autre org) est exclu — fail-closed.
   * `userId` optionnel: restreint EN PLUS aux prompts d'un employé (drill-down dashboard).
   */
  async search(
    embedding: number[],
    k = 5,
    userId?: string | null,
    orgId?: string | null,
  ): Promise<{ eventRef: string; userId: string | null; distance: number }[]> {
    const vec = `[${embedding.join(',')}]`;
    // Sans orgId, aucun cloisonnement possible → on ne renvoie rien (fail-closed).
    if (!orgId) return [];
    // $1=vec $2=k $3=orgId $4="member:<orgId>"
    const params: unknown[] = [vec, k, orgId, `member:${orgId}`];
    let userFilter = '';
    if (userId) {
      params.push(userId);
      userFilter = `AND pv."userId" = $5`;
    }
    return this.ds.query(
      `SELECT pv."eventRef", pv."userId", (pv.embedding <=> $1::vector) AS distance
       FROM prompt_vectors pv
       LEFT JOIN members m ON m.id::text = pv."userId"
       WHERE pv.embedding IS NOT NULL
         AND (m."accountId" = $3 OR pv."userId" = $4) ${userFilter}
       ORDER BY pv.embedding <=> $1::vector
       LIMIT $2`,
      params,
    );
  }

  /** Supprime des vecteurs par eventRef (droit à l'effacement / kill switch). */
  async deleteByRefs(eventRefs: string[]): Promise<void> {
    if (eventRefs.length === 0) return;
    await this.ds.query(`DELETE FROM prompt_vectors WHERE "eventRef" = ANY($1)`, [eventRefs]);
  }
}
