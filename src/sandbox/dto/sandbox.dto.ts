import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import type { SandboxRuntime } from '../../entities/sandbox.entity';

export class CreateSandboxDto {
  @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,31}$/) name: string;
  @IsIn(['python', 'node']) runtime: SandboxRuntime;
}

export class SandboxConfigDto {
  @IsInt() @Min(1) @Max(8) cpu: number;
  @IsInt() @Min(1) @Max(16) memory: number;
  @IsInt() @Min(1) @Max(120) timeout: number;
  @IsIn(['gateway', 'offline']) network: 'gateway' | 'offline';
}

export class SandboxSecretDto {
  @IsString() @Matches(/^(?!AERYTH_)[A-Z_][A-Z0-9_]{0,63}$/) name: string;
  @IsString() @Matches(/^[^\u0000]{1,2048}$/u) value: string;
}

export class StartSandboxDto {
  @IsString() @Matches(/\S/) @MaxLength(24_000) code: string;
  @IsOptional() @IsString() @Matches(/^[a-z0-9][a-z0-9._-]{0,63}$/) routeAlias?: string;
}
