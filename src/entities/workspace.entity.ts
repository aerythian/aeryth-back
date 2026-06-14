import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

/**
 * Workspace — projet isolé (app / env / client) sous un account (PRD §3ter).
 * Tout event appartient à exactement 1 workspace ; les données ne fuient jamais
 * entre workspaces. Le quota reste porté par l'account.
 */
@Entity('workspaces')
@Index(['accountId'])
export class Workspace {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  accountId: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
