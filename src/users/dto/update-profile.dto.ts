import { IsString, IsOptional, IsUUID, MaxLength, IsObject } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateProfileDto {
  @ApiProperty({ example: 'Alice', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  firstName?: string;

  @ApiProperty({ example: 'Smith', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  lastName?: string;

  @ApiProperty({ example: 'EMP-00421', required: false, description: 'Stable employee identifier' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  employeeId?: string;

  @ApiProperty({ example: '6f1c…uuid', required: false })
  @IsOptional()
  @IsUUID()
  orgId?: string;

  @ApiProperty({ example: 'Engineering', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  department?: string;

  @ApiProperty({ example: 'Senior Backend Engineer', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  position?: string;

  @ApiProperty({ example: { team: 'backend', role: 'lead' }, required: false })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
