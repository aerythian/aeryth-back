import { IsArray, IsBoolean, IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateProviderDto {
  @ApiProperty({ example: 'mistral', description: 'Clé stable (= provider des events)' })
  @IsString()
  @MinLength(1)
  providerId: string;

  @ApiProperty({ example: 'Mistral API' })
  @IsString()
  @MinLength(1)
  displayName: string;

  @ApiProperty({ enum: ['api', 'shadow'], example: 'api' })
  @IsIn(['api', 'shadow'])
  kind: string;

  @ApiProperty({ example: ['api.mistral.ai'], description: 'Hosts exacts ou suffixes' })
  @IsArray()
  @IsString({ each: true })
  hosts: string[];

  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  approved?: boolean;
}

export class UpdateProviderDto {
  @ApiProperty({ required: false, description: 'Cocher/décocher (sanctionné ou non)' })
  @IsOptional()
  @IsBoolean()
  approved?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  displayName?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  hosts?: string[];

  @ApiProperty({ required: false, enum: ['api', 'shadow'] })
  @IsOptional()
  @IsIn(['api', 'shadow'])
  kind?: string;
}
