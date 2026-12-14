import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';

export class GatewayTargetDto {
  @IsString() @Matches(/^[a-z][a-z0-9-]{0,47}$/) connector: string;
  @IsString() @Matches(/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,179}$/) model: string;
}

export class GatewayRouteDto {
  @IsString() @Matches(/^[a-z0-9][a-z0-9._-]{0,63}$/) alias: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(2) @ValidateNested({ each: true }) @Type(() => GatewayTargetDto)
  targets: GatewayTargetDto[];
  @IsBoolean() euOnly: boolean;
  @IsBoolean() privateOnly: boolean;
}

export class GatewayKeyDto {
  @IsString() @Matches(/\S/) @MaxLength(80) label: string;
}
