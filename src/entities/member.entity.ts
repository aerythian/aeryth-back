import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

/**
 * Membre d'un account, rattaché à UNE équipe (workspace). RBAC : owner | admin | member | dpo.
 * Un membre = une identité d'attribution (résolue via la clé d'ingestion). Le `workspaceId`
 * porte l'appartenance équipe (RH / Data / Dev…), ce qui permet le filtrage dashboard par team.
 * Le owner du compte n'a pas forcément d'équipe (workspaceId nullable).
 */
@Entity('members')
@Index(['accountId'])
@Index(['workspaceId'])
@Index(['accountId', 'email'], { unique: true })
export class Member {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  accountId: string;

  /** Équipe d'appartenance (workspace). Nullable pour l'owner non rattaché. */
  @Column({ type: 'uuid', nullable: true })
  workspaceId: string | null;

  @Column({ type: 'varchar', length: 255 })
  email: string;

  @Column({ type: 'varchar', length: 20, default: 'member' })
  role: string; // owner | admin | member | dpo

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
