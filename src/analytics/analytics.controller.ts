import { Body, Controller, Get, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { IngestTokenGuard } from '../common/ingest-token.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { AnalyticsService } from './analytics.service';
import { ModeService } from './mode.service';
import { IngestEventDto } from './dto/ingest-event.dto';
import { SetModeDto } from './dto/set-mode.dto';

@ApiTags('analytics')
@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly mode: ModeService,
  ) {}

  /** Ingestion proxy -> backend. Token partagé (pas JWT). */
  @Post('events')
  @HttpCode(202)
  @UseGuards(IngestTokenGuard)
  @ApiOperation({ summary: 'Ingest a usage event (proxy → backend, metadata only)' })
  async ingest(@Body() dto: IngestEventDto): Promise<{ ok: true }> {
    await this.analytics.ingest(dto);
    return { ok: true };
  }

  /** Mode effectif — poll par le proxy (kill switch FR13). Token partagé. */
  @Get('mode')
  @UseGuards(IngestTokenGuard)
  @ApiOperation({ summary: 'Get effective processing mode (proxy polls this)' })
  async getMode(@Query('scope') scope?: string): Promise<{ mode: string }> {
    return { mode: await this.mode.getMode(scope ?? 'global') };
  }

  /** Bascule du mode — dashboard (DPO/admin). JWT requis. */
  @Post('mode')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Set processing mode (full requires legalBasis+dpiaRef+cseInformed)' })
  async setMode(@Body() dto: SetModeDto, @Req() req: AuthenticatedRequest): Promise<{ mode: string }> {
    const saved = await this.mode.setMode(dto, req.user?.userId ?? null);
    return { mode: saved.mode };
  }

  /** Récapitulatif dashboard. JWT requis. */
  @Get('summary')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Dashboard summary (cost, tokens, model mix, shadow AI)' })
  async summary() {
    return this.analytics.summary();
  }

  /** Tendance d'usage par jour — graphe dashboard. JWT requis. */
  @Get('timeseries')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Daily usage trend (events, cost, tokens) over the last N days' })
  async timeseries(@Query('days') days?: string) {
    const n = Math.min(Math.max(Number(days) || 30, 1), 365);
    return this.analytics.timeseries(n);
  }
}
