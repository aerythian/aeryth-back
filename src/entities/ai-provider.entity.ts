import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

/**
 * Provider IA connu (catalogue dynamique — remplace le hardcode du proxy).
 * - kind=api    : endpoint API LLM sanctionné → MITM + parsing usage. `approved` = sanctionné.
 * - kind=shadow : outil IA grand public (claude.ai, chatgpt.com…) → détecté par host, tunnelé.
 * Le proxy poll /catalog et applique ce catalogue à chaud (fallback sur son hardcode si KO).
 */
@Entity('ai_providers')
export class AiProvider {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Clé stable (= ProviderId proxy / usage_events.provider): anthropic, openai, google… */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 100 })
  providerId: string;

  @Column({ type: 'varchar', length: 120 })
  displayName: string;

  @Column({ type: 'varchar', length: 20, default: 'api' })
  kind: string; // api | shadow

  /** Hostnames exacts ou suffixes matchés sur le SNI/Host. */
  @Column({ type: 'simple-array' })
  hosts: string[];

  @Column({ type: 'boolean', default: true })
  approved: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
