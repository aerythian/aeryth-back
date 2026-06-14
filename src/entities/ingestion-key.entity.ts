import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

/**
 * Clé d'ingestion — 1 clé = 1 URL d'ingestion dédiée + 1 secret (PRD §3ter).
 * Distribuée par membre/machine. Le secret n'est JAMAIS stocké en clair : on garde
 * seulement son SHA-256 (empreinte de lookup, identique au modèle key_identities du
 * proxy). Révocable seule.
 */
@Entity('ingestion_keys')
@Index(['workspaceId'])
export class IngestionKey {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;

  @Column({ type: 'uuid' })
  accountId: string;

  /** Membre attribué (nullable = clé machine, attribution non-nominative). */
  @Column({ type: 'uuid', nullable: true })
  memberId: string | null;

  @Column({ type: 'varchar', length: 255 })
  label: string;

  /** SHA-256 hex du secret. Jamais le secret en clair. */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 64 })
  secretHash: string;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
