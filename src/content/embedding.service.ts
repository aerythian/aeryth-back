import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';

/**
 * Génère l'embedding d'un prompt (pour pgvector).
 * Utilise @google/genai (déjà dans la stack). Sans clé: embedding local déterministe (démo).
 */
@Injectable()
export class EmbeddingService {
  private readonly logger = new Logger(EmbeddingService.name);
  private readonly client: GoogleGenAI | null;
  private readonly model: string;
  private readonly dim: number;

  constructor(private readonly config: ConfigService) {
    const apiKey = this.config.get<string>('GOOGLE_AI_API_KEY');
    this.client = apiKey ? new GoogleGenAI({ apiKey }) : null;
    this.model = this.config.get<string>('EMBEDDING_MODEL', 'gemini-embedding-001');
    this.dim = Number(this.config.get<string>('EMBEDDING_DIM', '768'));
  }

  async embed(text: string): Promise<number[]> {
    if (this.client) {
      try {
        // outputDimensionality borne la sortie à la dim de la colonne pgvector (768).
        // gemini-embedding-001 renvoie 3072 par défaut → mismatch sans ce paramètre.
        const res = await this.client.models.embedContent({
          model: this.model,
          contents: text,
          config: { outputDimensionality: this.dim },
        });
        const values = res.embeddings?.[0]?.values;
        if (values && values.length > 0) return values;
      } catch (err) {
        this.logger.warn(`embed API échouée, fallback local: ${(err as Error).message}`);
      }
    }
    return this.embedLocal(text);
  }

  /** Embedding déterministe local pour la démo (fonctionnel, pas sémantique). */
  private embedLocal(text: string): number[] {
    const vec = new Array<number>(this.dim).fill(0);
    for (let i = 0; i < text.length; i++) {
      vec[i % this.dim] += text.charCodeAt(i) / 255;
    }
    const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
    return vec.map((v) => v / norm);
  }
}
