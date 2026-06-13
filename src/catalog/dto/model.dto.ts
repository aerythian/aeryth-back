import { IsBoolean, IsOptional, IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateModelDto {
  @ApiProperty({ example: 'gpt-3.5-turbo', description: 'Nom exact du modèle (= events.model)' })
  @IsString()
  @MinLength(1)
  name: string;

  @ApiProperty({ required: false, example: 'openai', description: 'Provider rattaché (null = tous)' })
  @IsOptional()
  @IsString()
  providerId?: string | null;

  @ApiProperty({ required: false, default: true, description: 'false = décoché → unapproved' })
  @IsOptional()
  @IsBoolean()
  approved?: boolean;
}

export class UpdateModelDto {
  @ApiProperty({ required: false, description: 'Cocher/décocher le modèle' })
  @IsOptional()
  @IsBoolean()
  approved?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  providerId?: string | null;
}
