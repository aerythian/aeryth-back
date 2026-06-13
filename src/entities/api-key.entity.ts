import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

/**
 * Clé API d'un employé — table de liaison users ↔ usage/prompts.
 * Un user peut avoir plusieurs clés (OpenRouter provisionnée OU clé externe BYOK).
 * Le secret est chiffré at-rest (AES-256-GCM, cf. crypto.util). Jamais en clair en DB.
 * Tout event/prompt référence cette clé via apiKeyId → on remonte à l'employeeId.
 */
@Entity('api_keys')
@Index(['userId'])
@Index(['employeeId'])
export class ApiKey {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Propriétaire (users.id). */
  @Column({ type: 'varchar', length: 255 })
  userId: string;

  /** Dénormalisé pour le binding rapide des events. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  employeeId: string | null;

  @Column({ type: 'uuid', nullable: true })
  orgId: string | null;

  @Column({ type: 'varchar', length: 50, default: 'openrouter' })
  provider: string; // openrouter | anthropic | openai | ...

  @Column({ type: 'varchar', length: 20, default: 'byok' })
  source: string; // provisioned | byok

  @Column({ type: 'varchar', length: 255 })
  name: string;

  /** Handle de gestion OpenRouter (data.hash). null pour une clé externe. */
  @Column({ type: 'varchar', length: 255, unique: true, nullable: true })
  keyHash: string | null;

  /** Secret chiffré: base64(iv).base64(authTag).base64(ciphertext). */
  @Column({ type: 'text', select: false })
  ciphertext: string;

  @Column({ type: 'numeric', precision: 12, scale: 6, nullable: true })
  limitUsd: string | null;

  @Column({ type: 'boolean', default: false })
  disabled: boolean;

  /** userId de l'acteur ayant créé la clé (issu du JWT). */
  @Column({ type: 'varchar', length: 255, nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
