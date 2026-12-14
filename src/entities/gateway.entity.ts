import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type GatewayTarget = { connector: string; model: string };
export type GatewayOutcome = 'allowed' | 'rerouted' | 'blocked' | 'failed';

@Entity('gateway_routes')
@Index(['orgId', 'alias'], { unique: true })
export class GatewayRoute {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') orgId: string;
  @Column({ length: 64 }) alias: string;
  @Column('jsonb') targets: GatewayTarget[];
  @Column({ default: false }) euOnly: boolean;
  @Column({ default: false }) privateOnly: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}

@Entity('gateway_access_keys')
@Index(['orgId', 'createdAt'])
export class GatewayAccessKey {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') orgId: string;
  @Column({ length: 255 }) actorId: string;
  @Column({ length: 80 }) label: string;
  @Column({ length: 18 }) prefix: string;
  @Column({ length: 64, select: false, unique: true }) secretHash: string;
  @Column({ type: 'varchar', length: 64, nullable: true }) routeAlias: string | null;
  @Column({ default: false }) temporary: boolean;
  @Column({ type: 'timestamptz', nullable: true }) expiresAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) revokedAt: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}

@Entity('gateway_events')
@Index(['orgId', 'createdAt'])
export class GatewayEvent {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') orgId: string;
  @Column({ length: 255 }) actorId: string;
  @Column({ length: 64 }) alias: string;
  @Column({ type: 'varchar', length: 48, nullable: true }) connector: string | null;
  @Column({ type: 'varchar', length: 180, nullable: true }) model: string | null;
  @Column({ type: 'varchar', length: 16 }) outcome: GatewayOutcome;
  @Column({ type: 'int' }) status: number;
  @Column({ type: 'int' }) latencyMs: number;
  @Column({ type: 'int', nullable: true }) tokensIn: number | null;
  @Column({ type: 'int', nullable: true }) tokensOut: number | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
