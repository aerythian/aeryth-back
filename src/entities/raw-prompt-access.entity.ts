import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Metadata-only audit trail for decrypted raw-prompt access. */
@Entity('raw_prompt_accesses')
@Index(['orgId', 'createdAt'])
@Index(['eventRef', 'createdAt'])
export class RawPromptAccess {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  orgId: string;

  @Column({ type: 'uuid' })
  actorUserId: string;

  @Column({ type: 'varchar', length: 20 })
  action: 'read' | 'list';

  @Column({ type: 'varchar', length: 255, nullable: true })
  eventRef: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
