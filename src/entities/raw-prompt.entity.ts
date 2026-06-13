import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

/**
 * Prompt brut — MODE FULL UNIQUEMENT. Table SÉPARÉE des metadata (cloisonnement RGPD).
 * Chiffré at-rest (AES-256-GCM, clé hors-DB). Rétention courte, purgeable par userId.
 * Kill switch (FR13): purge de cette table coupe l'accès à tout contenu brut.
 *
 * Ne JAMAIS joindre aux analytics par défaut — accès DPO uniquement.
 */
@Entity('raw_prompts')
@Index(['userId'])
@Index(['eventRef'])
export class RawPrompt {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Corrélation avec l'UsageEvent (fourni par le proxy). */
  @Column({ type: 'varchar', length: 255 })
  eventRef: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  userId: string | null;

  /** Clé API ayant généré le prompt (table de liaison api_keys). */
  @Column({ type: 'uuid', nullable: true })
  apiKeyId: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  provider: string | null;

  /** Payload chiffré: base64(iv).base64(authTag).base64(ciphertext). */
  @Column({ type: 'text' })
  ciphertext: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  /** Rétention courte: date de purge prévue. */
  @Column({ type: 'timestamptz' })
  purgeAfter: Date;
}
