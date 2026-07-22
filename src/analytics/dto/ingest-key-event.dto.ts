import { IsString, IsOptional, IsInt, IsIn, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * Event metadata sent by the OSS RELAY (contract `/v1/w/{ws}/{key}/events`).
 * NEVER any prompt content. `ts` is in milliseconds since epoch (the relay sends no ISO).
 * Every field the relay sends must be declared here (ValidationPipe `forbidNonWhitelisted`).
 */
export class IngestKeyEventDto {
  @ApiProperty({ description: 'Measurement date, in ms since epoch', example: 1718616000000 })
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

  @ApiProperty({ required: false, nullable: true, description: 'Cache creation tokens (Claude)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  cacheCreation?: number | null;

  @ApiProperty({ required: false, nullable: true, description: 'Cache read tokens (Claude)' })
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
