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

  /** Crée l'extension + la colonne vector + l'index si absents (idempotent). */
  async onModuleInit(): Promise<void> {
    try {
      await this.ds.query('CREATE EXTENSION IF NOT EXISTS vector');
      // La table prompt_vectors est créée par TypeORM (synchronize). On ajoute la vraie
      // colonne vector + index ivfflat ici.
      await this.ds.query(
        `ALTER TABLE prompt_vectors ADD COLUMN IF NOT EXISTS embedding vector(${this.dim})`,
      );
      await this.ds.query(
        `CREATE INDEX IF NOT EXISTS prompt_vectors_embedding_idx
         ON prompt_vectors USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100)`,
      );
      this.logger.log(`pgvector prêt (dim=${this.dim})`);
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

  /** Recherche les k prompts les plus proches (similarité cosinus). Pour reformulations/RAG. */
  async search(embedding: number[], k = 5): Promise<{ eventRef: string; userId: string | null; distance: number }[]> {
    const vec = `[${embedding.join(',')}]`;
    return this.ds.query(
      `SELECT "eventRef", "userId", (embedding <=> $1::vector) AS distance
       FROM prompt_vectors
       WHERE embedding IS NOT NULL
       ORDER BY embedding <=> $1::vector
       LIMIT $2`,
      [vec, k],
    );
  }

  /** Supprime des vecteurs par eventRef (droit à l'effacement / kill switch). */
  async deleteByRefs(eventRefs: string[]): Promise<void> {
    if (eventRefs.length === 0) return;
    await this.ds.query(`DELETE FROM prompt_vectors WHERE "eventRef" = ANY($1)`, [eventRefs]);
  }
}
