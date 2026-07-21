import { IsString, IsOptional, IsInt, IsIn, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * Event metadata envoyé par le RELAIS OSS (contrat `/v1/w/{ws}/{key}/events`).
 * JAMAIS de contenu de prompt. `ts` est en millisecondes depuis epoch (pas d'ISO côté relais).
 * Tous les champs envoyés par le relais doivent figurer ici (ValidationPipe `forbidNonWhitelisted`).
 */
export class IngestKeyEventDto {
  @ApiProperty({ description: 'Date de la mesure, en ms depuis epoch', example: 1718616000000 })
  @IsInt()
  @Min(0)
  ts: number;

  @ApiProperty({ example: 'api.anthropic.com' })
  @IsString()
  host: string;

  @ApiProperty({ enum: ['approved', 'unapproved', 'shadow', 'unknown'], example: 'unknown' })
  @IsIn(['approved', 'unapproved', 'shadow', 'unknown'])
  toolStatus: string;

  @ApiProperty({ required: false, nullable: true, example: 'anthropic' })
  @IsOptional()
  @IsString()
  provider?: string | null;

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

  @ApiProperty({ required: false, nullable: true, description: 'Tokens de création de cache (Claude)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  cacheCreation?: number | null;

  @ApiProperty({ required: false, nullable: true, description: 'Tokens lus depuis le cache (Claude)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  cacheRead?: number | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  latencyMs?: number | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsString()
  appSource?: string | null;
}
