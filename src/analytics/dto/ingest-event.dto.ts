import { IsString, IsOptional, IsInt, IsIn, IsISO8601, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** Event metadata envoyé par le proxy. JAMAIS de contenu de prompt. */
export class IngestEventDto {
  @ApiProperty({ required: false, nullable: true, description: 'Stable proxy event reference for idempotency and content correlation' })
  @IsOptional()
  @IsString()
  eventRef?: string | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsString()
  userId?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    description: 'OpenRouter key hash — resolves the event to its owning employee',
  })
  @IsOptional()
  @IsString()
  apiKeyHash?: string | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsString()
  appSource?: string | null;

  @ApiProperty({ required: false, nullable: true, example: 'anthropic' })
  @IsOptional()
  @IsString()
  provider?: string | null;

  @ApiProperty({ example: 'approved', enum: ['approved', 'unapproved', 'shadow', 'unknown'] })
  @IsIn(['approved', 'unapproved', 'shadow', 'unknown'])
  toolStatus: string;

  @ApiProperty({ required: false, nullable: true, example: 'claude-sonnet-4-6' })
  @IsOptional()
  @IsString()
  model?: string | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  tokensIn?: number | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  tokensOut?: number | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  latencyMs?: number | null;

  @ApiProperty({ example: 'api.anthropic.com' })
  @IsString()
  host: string;

  @ApiProperty({ example: '2026-06-13T10:00:00.000Z' })
  @IsISO8601()
  ts: string;
}
