import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Pinecone = index vectoriel. On y stocke UNIQUEMENT le vecteur + metadata légère
 * (eventRef, userId, label). JAMAIS le texte brut (PRD §5).
 * Le texte se relit dans Postgres (raw_prompts) via eventRef.
 *
 * Import dynamique de @pinecone-database/pinecone (dep optionnelle): si absente ou
 * sans clé API, le service tourne en no-op pour ne pas bloquer la démo.
 */
@Injectable()
export class PineconeService implements OnModuleInit {
  private readonly logger = new Logger(PineconeService.name);
  private index: unknown = null;
  private enabled = false;
  private readonly indexName: string;

  constructor(private readonly config: ConfigService) {
    this.indexName = this.config.get<string>('PINECONE_INDEX', 'policy-corpus');
  }

  async onModuleInit(): Promise<void> {
    const apiKey = this.config.get<string>('PINECONE_API_KEY');
    if (!apiKey) {
      this.logger.warn('PINECONE_API_KEY absent — Pinecone en no-op (démo)');
      return;
    }
    try {
      const mod = (await import('@pinecone-database/pinecone')) as {
        Pinecone: new (opts: { apiKey: string }) => { index: (n: string) => unknown };
      };
      const client = new mod.Pinecone({ apiKey });
      this.index = client.index(this.indexName);
      this.enabled = true;
      this.logger.log(`Pinecone activé (index=${this.indexName})`);
    } catch (err) {
      this.logger.warn(`Pinecone init échouée — no-op: ${(err as Error).message}`);
    }
  }

  /** Upsert d'un vecteur de prompt. Metadata légère seulement. */
  async upsertPromptVector(args: {
    eventRef: string;
    userId: string | null;
    embedding: number[];
    label?: string;
  }): Promise<boolean> {
    if (!this.enabled || !this.index) return false;
    const idx = this.index as {
      upsert: (v: { id: string; values: number[]; metadata: Record<string, string> }[]) => Promise<void>;
    };
    await idx.upsert([
      {
        id: args.eventRef,
        values: args.embedding,
        metadata: {
          eventRef: args.eventRef,
          userId: args.userId ?? 'unknown',
          ...(args.label ? { label: args.label } : {}),
        },
      },
    ]);
    return true;
  }

  /** Supprime des vecteurs par eventRef (droit à l'effacement / kill switch). */
  async deleteByRefs(eventRefs: string[]): Promise<void> {
    if (!this.enabled || !this.index || eventRefs.length === 0) return;
    const idx = this.index as { deleteMany: (ids: string[]) => Promise<void> };
    await idx.deleteMany(eventRefs);
  }
}
