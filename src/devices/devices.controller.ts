import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { IngestTokenGuard } from '../common/ingest-token.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { DevicesService } from './devices.service';
import { UpsertDeviceDto } from './dto/upsert-device.dto';

@ApiTags('devices')
@Controller('devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  /** Résolution IP → identifiant. Appelé par le proxy (token partagé). */
  @Get('resolve')
  @UseGuards(IngestTokenGuard)
  @ApiOperation({ summary: 'Resolve a source IP to a device/user identifier (proxy calls this)' })
  async resolve(@Query('ip') ip: string) {
    return this.devices.resolve(ip);
  }

  /** Résolution empreinte clé API → employé. Appelé par le proxy (token partagé). */
  @Get('resolve-key')
  @UseGuards(IngestTokenGuard)
  @ApiOperation({ summary: 'Resolve an API key SHA-256 to an employee (proxy calls this)' })
  async resolveKey(@Query('hash') hash: string) {
    return (await this.devices.resolveKey(hash)) ?? { userId: null, org: null };
  }

  /** Enregistre une empreinte de clé → employé. Dashboard (JWT). */
  @Post('keys')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Map an API key (SHA-256) to an employee' })
  upsertKey(@Body() body: { keySha256: string; userId: string; org?: string }) {
    return this.devices.upsertKey(body.keySha256, body.userId, body.org);
  }

  /** Liste des postes connus. Dashboard (JWT). */
  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'List known devices' })
  list() {
    return this.devices.list();
  }

  /** Nommer/mettre à jour un poste (ip → userId). Dashboard (JWT). */
  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Map an IP to a device/user identifier' })
  upsert(@Body() dto: UpsertDeviceDto) {
    return this.devices.upsert(dto.ip, dto.userId, dto.hostname, dto.org);
  }
}
