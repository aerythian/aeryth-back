import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** A tenant-owned outbound telemetry destination. Secrets are encrypted before storage. */
@Entity('telemetry_connectors')
@Index(['orgId', 'enabled'])
export class TelemetryConnector {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  orgId: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  /** Kept extensible: OTLP/HTTP is the first driver. */
  @Column({ type: 'varchar', length: 40, default: 'otlp_http' })
  type: string;

  /** OTLP base endpoint. Signal paths are appended by the driver. */
  @Column({ type: 'varchar', length: 2048 })
  endpoint: string;

  /** AES-GCM encrypted JSON object of request headers. Never returned through the API. */
  @Column({ type: 'text', nullable: true })
  encryptedHeaders: string | null;

  @Column({ type: 'jsonb', default: () => "'[\"logs\",\"metrics\"]'::jsonb" })
  signals: string[];

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  lastSuccessAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastFailureAt: Date | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  lastError: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
