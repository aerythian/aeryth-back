import { IsIn, IsOptional, IsString, IsBoolean } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** Bascule du mode de traitement (FR13 kill switch + FR12 gate compliance). */
export class SetModeDto {
  @ApiProperty({ enum: ['rgpd', 'full'] })
  @IsIn(['rgpd', 'full'])
  mode: string;

  @ApiProperty({ required: false, default: 'global' })
  @IsOptional()
  @IsString()
  scope?: string;

  // Gate compliance — requis pour passer en full (ignoré pour rgpd).
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  legalBasis?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  dpiaRef?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  cseInformed?: boolean;
}
