import { IsOptional, IsString, IsNumber, Min, MaxLength, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** Enregistre une clé API externe (BYOK) fournie par l'employé, liée à son compte. */
export class AddKeyDto {
  @ApiProperty({ example: 'anthropic', description: 'Provider name (anthropic, openai, …)' })
  @IsString()
  @MaxLength(50)
  provider: string;

  @ApiProperty({ example: 'Anthropic — personal', description: 'Label for the key' })
  @IsString()
  @MaxLength(255)
  name: string;

  @ApiProperty({ example: 'sk-ant-…', description: 'The external API key secret (stored encrypted)' })
  @IsString()
  @MinLength(8)
  key: string;

  @ApiProperty({ example: 20, required: false, description: 'Monthly USD spending limit (informational)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  limitUsd?: number;
}
