import { IsString, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpsertKeyIdentityDto {
  @ApiProperty({ example: 'a'.repeat(64), description: 'SHA-256 fingerprint of the API key' })
  @IsString()
  @Matches(/^[a-fA-F0-9]{64}$/)
  keySha256: string;

  @ApiProperty({ example: 'member UUID or machine identity' })
  @IsString()
  userId: string;
}
