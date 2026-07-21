import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/roles.decorator';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { UserRole } from '../entities/user.entity';
import { CreateTelemetryConnectorDto, UpdateTelemetryConnectorDto } from './dto';
import { TelemetryService } from './telemetry.service';

@ApiTags('connectors')
@ApiBearerAuth()
@ApiCookieAuth('auth-token')
@Roles(UserRole.ADMIN, UserRole.DPO)
@Controller('connectors')
export class TelemetryController {
  constructor(private readonly telemetry: TelemetryService) {}

  @Get()
  @ApiOperation({ summary: 'List outbound telemetry connectors for the current organization' })
  list(@Req() req: AuthenticatedRequest) { return this.telemetry.list(req.user.orgId); }

  @Post()
  @ApiOperation({ summary: 'Create an OTLP/HTTP telemetry connector. Headers are write-only.' })
  create(@Req() req: AuthenticatedRequest, @Body() dto: CreateTelemetryConnectorDto) { return this.telemetry.create(req.user.orgId, dto); }

  @Get(':id')
  @ApiOperation({ summary: 'Get a connector without its encrypted credentials' })
  get(@Req() req: AuthenticatedRequest, @Param('id') id: string) { return this.telemetry.get(req.user.orgId, id); }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a connector; supplied headers replace prior headers' })
  update(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: UpdateTelemetryConnectorDto) { return this.telemetry.update(req.user.orgId, id, dto); }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a connector and its pending deliveries' })
  remove(@Req() req: AuthenticatedRequest, @Param('id') id: string) { return this.telemetry.remove(req.user.orgId, id); }

  @Post(':id/test')
  @ApiOperation({ summary: 'Send a synthetic OTLP event and update connector health' })
  test(@Req() req: AuthenticatedRequest, @Param('id') id: string) { return this.telemetry.test(req.user.orgId, id); }

  @Get(':id/health')
  @ApiOperation({ summary: 'Get connector delivery health and pending outbox count' })
  health(@Req() req: AuthenticatedRequest, @Param('id') id: string) { return this.telemetry.health(req.user.orgId, id); }
}
