import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export type SandboxRuntime = 'python' | 'node';
export type SandboxConfig = { cpu: number; memory: number; timeout: number; network: 'offline' | 'gateway' };
export type SandboxRunState = 'starting' | 'running' | 'completed' | 'failed' | 'stopped' | 'timed-out';

@Entity('sandbox_environments')
@Index(['orgId', 'ownerId', 'name'], { unique: true })
export class SandboxEnvironment {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') orgId: string;
  @Column('uuid') ownerId: string;
  @Column({ length: 32 }) name: string;
  @Column({ type: 'varchar', length: 12 }) runtime: SandboxRuntime;
  @Column('jsonb') config: SandboxConfig;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}

@Entity('sandbox_secrets')
@Index(['sandboxId', 'name'], { unique: true })
export class SandboxSecret {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') sandboxId: string;
  @Column({ length: 64 }) name: string;
  @Column({ type: 'text', select: false }) ciphertext: string;
}

@Entity('sandbox_runs')
@Index(['sandboxId', 'createdAt'])
@Index(['sandboxId'], { unique: true, where: '"state" IN (\'starting\', \'running\')' })
export class SandboxRun {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') sandboxId: string;
  @Column({ type: 'varchar', length: 16 }) state: SandboxRunState;
  @Column({ type: 'uuid', nullable: true }) gatewayKeyId: string | null;
  @Column({ type: 'int', nullable: true }) exitCode: number | null;
  @Column({ type: 'text', default: '' }) output: string;
  @Column({ type: 'timestamptz', nullable: true }) finishedAt: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
