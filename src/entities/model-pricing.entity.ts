import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

/**
 * Tarif token + facteur CO2 par modèle. Source de vérité du calcul coût/CO2 (remplace
 * le hardcode `pricing.util`).
 * - `priceIn`/`priceOut` (USD / token): synchronisés depuis l'API OpenRouter /models (réel).
 * - `co2Per1k` (g eq. / 1k tokens): facteur estimé, seedé puis éditable par admin (DB),
 *   OpenRouter n'expose pas le CO2. `source=manual` protège l'override d'un re-sync.
 */
@Entity('model_pricing')
export class ModelPricing {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Nom normalisé du modèle (= clé de matching avec usage_events.model). */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 150 })
  model: string;

  /** Id OpenRouter complet, ex: anthropic/claude-opus-4.8 (traçabilité du sync). */
  @Column({ type: 'varchar', length: 200, nullable: true })
  openrouterId: string | null;

  /** Prix input en USD / token (haute précision: OpenRouter va jusqu'à ~1e-8). */
  @Column({ type: 'numeric', precision: 16, scale: 12, default: 0 })
  priceIn: string;

  /** Prix output en USD / token. */
  @Column({ type: 'numeric', precision: 16, scale: 12, default: 0 })
  priceOut: string;

  /** Facteur CO2 en g eq. / 1k tokens (estimation, éditable). */
  @Column({ type: 'numeric', precision: 8, scale: 3, default: 2.5 })
  co2Per1k: string;

  /** openrouter = prix issu du sync | manual = override admin (non écrasé au sync). */
  @Column({ type: 'varchar', length: 20, default: 'openrouter' })
  source: string;

  /** Dernier sync OpenRouter réussi pour cette ligne. */
  @Column({ type: 'timestamptz', nullable: true })
  syncedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
