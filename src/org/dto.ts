import { IsEmail, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateWorkspaceDto {
  @ApiProperty({ example: 'acme-prod' })
  @IsString()
  @MaxLength(255)
  name: string;
}

export class CreateKeyDto {
  @ApiProperty({ example: 'Laptop — Alice', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  label?: string;

  @ApiProperty({ required: false, nullable: true, description: 'Member to attribute the key to' })
  @IsOptional()
  @IsString()
  memberId?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    description: 'BYOK: paste your own OpenRouter key (sk-or-...). If omitted, one is provisioned.',
  })
  @IsOptional()
  @IsString()
  openRouterKey?: string | null;
}

export class InviteMemberDto {
  @ApiProperty({ example: 'dev@acme.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ enum: ['admin', 'member', 'dpo'] })
  @IsIn(['admin', 'member', 'dpo'])
  role: string;

  @ApiProperty({ required: false, nullable: true, description: 'Optional team to assign on creation' })
  @IsOptional()
  @IsString()
  workspaceId?: string | null;
}

export class MoveMemberDto {
  @ApiProperty({ required: false, nullable: true, description: 'Target team (null = remove from team)' })
  @IsOptional()
  @IsString()
  workspaceId?: string | null;
}

export class SetRoleDto {
  @ApiProperty({ enum: ['admin', 'member', 'dpo'] })
  @IsIn(['admin', 'member', 'dpo'])
  role: string;
}

export class SetPlanDto {
  @ApiProperty({ enum: ['free', 'starter', 'business', 'enterprise'] })
  @IsIn(['free', 'starter', 'business', 'enterprise'])
  plan: string;
}
