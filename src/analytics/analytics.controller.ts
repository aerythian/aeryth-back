import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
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

  /** Classement d'usage par utilisateur — dashboard Users. JWT requis. */
  @Get('users')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-user usage breakdown (events, cost, tokens, CO2, models, shadow)' })
  async usersBreakdown() {
    return this.analytics.usersBreakdown();
  }

  /** Répartition approved/shadow/unknown — donut Users. JWT requis. */
  @Get('tool-status')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Tool-status split (approved / shadow / unknown)' })
  async toolStatus() {
    return this.analytics.toolStatusBreakdown();
  }

  /** Classement d'usage par modèle — dashboard Models. JWT requis. */
  @Get('models')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-model usage (requests, users, cost, tokens, CO2, latency, shadow)' })
  async modelsBreakdown() {
    return this.analytics.modelsBreakdown();
  }

  /** Tendance d'usage par modèle et par jour — multi-lignes Models. JWT requis. */
  @Get('models/timeseries')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-model daily usage trend over the last N days' })
  async modelsTimeseries(@Query('days') days?: string) {
    const n = Math.min(Math.max(Number(days) || 30, 1), 365);
    return this.analytics.modelsTimeseries(n);
  }

  /** Récapitulatif risque (shadow AI, classification). JWT requis. */
  @Get('risk/summary')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Risk summary (shadow AI counts, cost, users, hosts, classification)' })
  async riskSummary() {
    return this.analytics.riskSummary();
  }

  /** Destinations shadow (hôtes non approuvés). JWT requis. */
  @Get('risk/shadow-hosts')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Unapproved (shadow) destination hosts' })
  async shadowHosts() {
    return this.analytics.shadowHosts();
  }

  /** Utilisateurs avec usage shadow. JWT requis. */
  @Get('risk/shadow-users')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Users with shadow-AI usage (offenders)' })
  async shadowUsers() {
    return this.analytics.shadowUsers();
  }

  /** Accès approuvé vs shadow par fournisseur (off-channel). JWT requis. */
  @Get('risk/by-provider')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Approved vs shadow access per provider (off-channel usage)' })
  async riskByProvider() {
    return this.analytics.riskByProvider();
  }

  /** Tendance du risque par jour. JWT requis. */
  @Get('risk/timeseries')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Daily approved/shadow/unknown counts over the last N days' })
  async riskTimeseries(@Query('days') days?: string) {
    const n = Math.min(Math.max(Number(days) || 30, 1), 365);
    return this.analytics.riskTimeseries(n);
  }

  /** Classement utilisateurs par usage personnel/sensible — dashboard Prompts. JWT requis. */
  @Get('prompt-users')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-user personal/sensitive prompt leaderboard' })
  async promptUsers() {
    return this.analytics.promptUsers();
  }

  /** Fréquence des catégories de données sensibles — dashboard Prompts. JWT requis. */
  @Get('prompt-categories')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Sensitive data-category frequency (pii / financial / credentials …)' })
  async promptCategories() {
    return this.analytics.sensitiveCategories();
  }

  /** Détail des modèles utilisés par un utilisateur (drill-down dashboard Users). JWT requis. */
  @Get('users/:userId/models')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-model usage for a single user (count, cost, tokens)' })
  async userModels(@Param('userId') userId: string) {
    return this.analytics.userModels(userId);
  }

  /** Destinations shadow utilisées par un utilisateur (drill-down Risk). JWT requis. */
  @Get('users/:userId/shadow-hosts')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-host shadow usage for a single user (count, tokens exposed, cost)' })
  async userShadowHosts(@Param('userId') userId: string) {
    return this.analytics.userShadowHosts(userId);
  }
}
