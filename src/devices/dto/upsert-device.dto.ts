import { IsString, IsOptional } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpsertDeviceDto {
  @ApiProperty({ example: '192.168.1.42' })
  @IsString()
  ip: string;

  @ApiProperty({ example: 'poste-decathlon-4521' })
  @IsString()
  userId: string;

  @ApiProperty({ required: false, example: 'PC-DECATHLON-4521' })
  @IsOptional()
  @IsString()
  hostname?: string;

  @ApiProperty({ required: false, example: 'Decathlon' })
  @IsOptional()
  @IsString()
  org?: string;
}
