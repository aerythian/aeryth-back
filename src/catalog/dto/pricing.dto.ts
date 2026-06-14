import { IsNumber, IsOptional, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** Override admin d'un tarif/CO2. Tout champ fourni fige la ligne en `manual`. */
export class UpdatePricingDto {
  @ApiProperty({ required: false, example: 0.000005, description: 'Prix input USD / token' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  priceIn?: number;

  @ApiProperty({ required: false, example: 0.000025, description: 'Prix output USD / token' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  priceOut?: number;

  @ApiProperty({ required: false, example: 4.0, description: 'Facteur CO2 g eq. / 1k tokens' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  co2Per1k?: number;
}
