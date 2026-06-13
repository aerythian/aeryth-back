import { IsOptional, IsString, IsNumber, Min, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** Provisionne une clé OpenRouter pour l'employé authentifié. */
export class ProvisionKeyDto {
  @ApiProperty({ example: 'OpenRouter — laptop', required: false, description: 'Label for the key' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  @ApiProperty({ example: 20, required: false, description: 'Monthly USD spending limit' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  limitUsd?: number;
}
