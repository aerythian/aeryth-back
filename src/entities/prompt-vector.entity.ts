import { Entity, PrimaryColumn, Column, CreateDateColumn, Index } from 'typeorm';

/**
 * Vecteur d'embedding d'un prompt (pgvector) — MODE FULL uniquement.
 * Index = source-of-truth pattern: ici le VECTEUR + metadata légère (eventRef, userId, label).
 * Le texte brut est ailleurs (raw_prompts, chiffré). On relie via eventRef.
 *
 * La colonne `embedding` est de type pgvector `vector(N)`. TypeORM ne type pas vector
 * nativement → on déclare en colonne texte et on caste en SQL (voir VectorService).
 */
@Entity('prompt_vectors')
@Index(['userId'])
export class PromptVector {
  /** = eventRef (corrélation avec UsageEvent + raw_prompts). */
  @PrimaryColumn({ type: 'varchar', length: 255 })
  eventRef: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  userId: string | null;

  /** Clé API ayant généré le prompt (table de liaison api_keys). */
  @Column({ type: 'uuid', nullable: true })
  apiKeyId: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  label: string | null; // pro | perso | ambigu

  // Colonne réelle créée/gérée en SQL brut (type vector). Déclarée ici pour la table.
  @Column({ type: 'text', nullable: true, select: false })
  embeddingRaw: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
