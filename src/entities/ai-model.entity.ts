import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

/**
 * Modèle IA inscrit au catalogue. Sémantique "blocklist par exception":
 * un modèle utilisé sur un provider approuvé est `approved` SAUF s'il existe ici une ligne
 * avec approved=false (décoché). → toolStatus `unapproved` (distinct de `shadow`).
 */
@Entity('ai_models')
@Index(['providerId', 'name'])
export class AiModel {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Nom exact du modèle (= usage_events.model), ex: gpt-4o, claude-sonnet-4-6. */
  @Column({ type: 'varchar', length: 150 })
  name: string;

  /** Provider rattaché (clé stable). null = s'applique quel que soit le provider. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  providerId: string | null;

  @Column({ type: 'boolean', default: true })
  approved: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
