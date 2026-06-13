import { Entity, PrimaryColumn, Column, UpdateDateColumn } from 'typeorm';

/**
 * Mode de traitement effectif par périmètre (FR12/FR13).
 * Le proxy poll ceci (GET /api/analytics/mode) pour le kill switch.
 * scope='global' = mode par défaut du parc. Défaut rgpd (metadata-only).
 */
@Entity('processing_policies')
export class ProcessingPolicy {
  @PrimaryColumn({ type: 'varchar', length: 100 })
  scope: string; // global | org:<id> | team:<id> | user:<id>

  @Column({ type: 'varchar', length: 10, default: 'rgpd' })
  mode: string; // rgpd | full

  // Gate compliance — requis pour passer en full (FR12).
  @Column({ type: 'varchar', length: 255, nullable: true })
  legalBasis: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  dpiaRef: string | null;

  @Column({ type: 'boolean', default: false })
  cseInformed: boolean;

  @Column({ type: 'varchar', length: 255, nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
