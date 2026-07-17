import { Body, Controller, Ip, Post } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Public } from '../auth/public.decorator';
import { OrgService } from './org.service';

class BindKeyDto {
  @ApiProperty({ description: 'Ingestion key secret (proves identity)' })
  @IsString()
  secret: string;
}

/**
 * Endpoint PUBLIC (le secret de la clé EST la preuve d'identité, pas de JWT).
 * Appelé par `source scripts/proxy-env.sh <clé>` pour lier l'IP du poste à la clé,
 * afin que tout le trafic LLM de ce poste remonte attribué au bon membre/org.
 */
@ApiTags('org')
@Controller('keys')
export class BindController {
  constructor(private readonly org: OrgService) {}

  @Post('bind')
  @Public()
  @ApiOperation({ summary: 'Bind the caller machine IP to an ingestion key (proxy-env setup)' })
  async bind(@Body() dto: BindKeyDto, @Ip() ip: string) {
    // Do not trust X-Forwarded-For here: this public endpoint treats the key as proof
    // of identity, so an arbitrary forwarded address would let a caller bind another host.
    const clientIp = (ip || '').replace(/^::ffff:/, '');
    return this.org.bindKeyToIp(dto.secret, clientIp);
  }
}
