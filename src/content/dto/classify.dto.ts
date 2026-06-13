import { IsString, IsOptional } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * Contenu du prompt — envoyé par le proxy en MODE FULL uniquement.
 * Le backend re-vérifie le mode avant de traiter (défense en profondeur).
 */
export class ClassifyDto {
  @ApiProperty({ description: 'Corrélation avec UsageEvent' })
  @IsString()
  eventRef: string;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsString()
  userId?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    description: 'OpenRouter key hash — resolves the prompt to its owning employee',
  })
  @IsOptional()
  @IsString()
  apiKeyHash?: string | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsString()
  provider?: string | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsString()
  model?: string | null;

  @ApiProperty({ description: 'Prompt complet (brut)' })
  @IsString()
  requestBody: string;
}
