import { IsString, IsOptional, IsInt, Min, Max } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** Requête de recherche sémantique sur les prompts capturés (pgvector). */
export class SearchDto {
  @ApiProperty({ description: 'Requête en langage naturel' })
  @IsString()
  query: string;

  @ApiProperty({ required: false, description: 'Nombre de résultats (1-50, défaut 10)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  k?: number;

  @ApiProperty({ required: false, nullable: true, description: 'Restreint aux prompts d’un employé' })
  @IsOptional()
  @IsString()
  userId?: string | null;
}
