import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

/**
 * Poste/machine d'entreprise identifié par son IP source (vue par le proxy).
 * Permet d'attribuer un userId/poste au trafic LLM sans rien installer sur la machine.
 * Mapping géré en base, éditable via l'API/dashboard.
 */
@Entity('devices')
export class Device {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** IP source du poste (telle que vue par le proxy). Clé de résolution. */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 64 })
  ip: string;

  /** Identifiant attribué (ex: poste-decathlon-4521, ou un user). */
  @Column({ type: 'varchar', length: 255 })
  userId: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  hostname: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  org: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
