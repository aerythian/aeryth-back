import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

/**
 * Résolution API key → employé. Table SÉPARÉE de api_keys (gérée par l'équipe employee-keys)
 * pour éviter tout conflit. On ne stocke JAMAIS la clé en clair: seulement son SHA-256
 * (empreinte de lookup). Le proxy hash la clé reçue et résout via cette empreinte.
 *
 * Modèle clés par-employé: une empreinte = un employé.
 */
@Entity('key_identities')
export class KeyIdentity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** SHA-256 hex de la clé API (jamais la clé en clair). Clé de lookup. */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 64 })
  keySha256: string;

  /** Employé/poste propriétaire de la clé. */
  @Column({ type: 'varchar', length: 255 })
  userId: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  org: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
