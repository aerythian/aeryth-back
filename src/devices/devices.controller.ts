import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { IngestTokenGuard } from '../common/ingest-token.guard';
import { Public } from '../auth/public.decorator';
import { Roles } from '../auth/roles.decorator';
import { UserRole } from '../entities/user.entity';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { DevicesService } from './devices.service';
import { UpsertDeviceDto } from './dto/upsert-device.dto';
import { UpsertKeyIdentityDto } from './dto/upsert-key-identity.dto';

@ApiTags('devices')
@Controller('devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  /** Résolution IP → identifiant. Appelé par le proxy (token partagé, pas de JWT). */
  @Get('resolve')
  @Public()
  @UseGuards(IngestTokenGuard)
  @ApiOperation({ summary: 'Resolve a source IP to a device/user identifier (proxy calls this)' })
  async resolve(@Query('ip') ip: string) {
    return this.devices.resolve(ip);
  }

  /** Résolution empreinte clé API → employé. Appelé par le proxy (token partagé, pas de JWT). */
  @Get('resolve-key')
  @Public()
  @UseGuards(IngestTokenGuard)
  @ApiOperation({ summary: 'Resolve an API key SHA-256 to an employee (proxy calls this)' })
  async resolveKey(@Query('hash') hash: string) {
    return (await this.devices.resolveKey(hash)) ?? { userId: null, org: null };
  }

  /** Enregistre une empreinte de clé → employé. Dashboard (JWT global). */
  @Post('keys')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Map an API key (SHA-256) to an employee' })
  upsertKey(@Req() req: AuthenticatedRequest, @Body() dto: UpsertKeyIdentityDto) {
    return this.devices.upsertKey(dto.keySha256, dto.userId, req.user.orgId);
  }

  /** Liste des postes connus. Dashboard (JWT global). */
  @Get()
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'List known devices' })
  list(@Req() req: AuthenticatedRequest) {
    return this.devices.list(req.user.orgId);
  }

  /** List registered API-key fingerprints for the current organization. */
  @Get('keys')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'List API key fingerprints mapped to employees' })
  listKeys(@Req() req: AuthenticatedRequest) {
    return this.devices.listKeys(req.user.orgId);
  }

  /** Nommer/mettre à jour un poste (ip → userId). Dashboard (JWT global). */
  @Post()
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Map an IP to a device/user identifier' })
  upsert(@Req() req: AuthenticatedRequest, @Body() dto: UpsertDeviceDto) {
    return this.devices.upsert(dto.ip, dto.userId, dto.hostname, req.user.orgId);
  }
}
