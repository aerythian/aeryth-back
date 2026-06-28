import { Body, Controller, Ip, Post, Req } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';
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
  async bind(@Body() dto: BindKeyDto, @Ip() ip: string, @Req() req: Request) {
    // Derrière le proxy/docker, l'IP réelle peut être dans X-Forwarded-For.
    const fwd = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim();
    const clientIp = (fwd || ip || '').replace(/^::ffff:/, '');
    return this.org.bindKeyToIp(dto.secret, clientIp);
  }
}
