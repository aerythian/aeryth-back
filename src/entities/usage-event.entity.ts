import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

/**
 * Metadata d'usage LLM captée par le proxy. Source de vérité analytics.
 * JAMAIS de contenu de prompt ici (cf. PRD §5 — pattern index/source-of-truth).
 */
@Entity('usage_events')
@Index(['userId', 'ts'])
@Index(['provider', 'ts'])
@Index(['apiKeyId'])
@Index(['workspaceId'])
@Index(['eventRef'], { unique: true, where: '"eventRef" IS NOT NULL' })
export class UsageEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Stable upstream correlation id, supplied by the proxy when available. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  eventRef: string | null;

  @Column({ type: 'uuid', nullable: true })
  orgId: string | null;

  /**
   * Équipe (workspace) à laquelle l'usage est rattaché, renseignée à l'ingestion
   * depuis la clé qui l'a émis. Stockée ici plutôt que déduite du membre : une clé
   * peut être nominative ou machine, et un membre peut n'appartenir à aucune équipe
   * — dans les deux cas l'usage appartient quand même à l'équipe de la clé.
   * Null pour le canal proxy historique (token partagé, sans notion d'équipe).
   */
  @Column({ type: 'uuid', nullable: true })
  workspaceId: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  userId: string | null;

  /** Clé API ayant généré l'event (table de liaison api_keys). */
  @Column({ type: 'uuid', nullable: true })
  apiKeyId: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  appSource: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  provider: string | null;

  @Column({ type: 'varchar', length: 20, default: 'approved' })
  toolStatus: string; // approved | unapproved | shadow | unknown

  @Column({ type: 'varchar', length: 100, nullable: true })
  model: string | null;

  @Column({ type: 'int', nullable: true })
  tokensIn: number | null;

  @Column({ type: 'int', nullable: true })
  tokensOut: number | null;

  @Column({ type: 'numeric', precision: 12, scale: 6, default: 0 })
  costUsd: string;

  @Column({ type: 'numeric', precision: 10, scale: 4, nullable: true })
  co2g: string | null;

  @Column({ type: 'int', nullable: true })
  latencyMs: number | null;

  @Column({ type: 'varchar', length: 255 })
  host: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  classification: string | null; // pro | perso | ambigu | null

  /** Niveau de risque d'exposition (LLM-judge, mode full). */
  @Column({ type: 'varchar', length: 10, nullable: true })
  riskLevel: string | null; // low | medium | high | null

  /** Score de sensibilité 0-100 (LLM-judge, mode full). */
  @Column({ type: 'int', nullable: true })
  sensitivityScore: number | null;

  /** Catégories de données sensibles détectées (LLM-judge, mode full). */
  @Column({ type: 'jsonb', nullable: true })
  riskCategories: string[] | null;

  @Column({ type: 'timestamptz' })
  ts: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
