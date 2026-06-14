import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

/**
 * Compte (org) — unité de facturation + quota (PRD §3ter).
 * Le plan vit ICI, jamais sur le workspace : multiplier les workspaces ne contourne
 * pas le quota. `user.orgId` référence cet account.
 */
@Entity('accounts')
export class Account {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 20, default: 'free' })
  plan: string; // free | starter | business | enterprise

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
