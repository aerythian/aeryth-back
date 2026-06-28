import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { IngestTokenGuard } from '../common/ingest-token.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles, isPrivileged } from '../auth/roles.decorator';
import { UserRole } from '../entities/user.entity';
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
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.DPO)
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
  @ApiOperation({ summary: 'Dashboard summary (cost, tokens, model mix, shadow AI). Optional team filter via userIds.' })
  async summary(@Req() req: AuthenticatedRequest, @Query('userIds') userIds?: string) {
    const ids = await this.scopedIds(req, userIds);
    return this.analytics.summary(req.user.orgId ?? null, ids);
  }

  /** Tendance d'usage par jour — graphe dashboard. JWT requis. */
  @Get('timeseries')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Daily usage trend (events, cost, tokens) over the last N days' })
  async timeseries(
    @Req() req: AuthenticatedRequest,
    @Query('days') days?: string,
    @Query('userIds') userIds?: string,
  ) {
    const n = Math.min(Math.max(Number(days) || 30, 1), 365);
    const ids = await this.scopedIds(req, userIds);
    return this.analytics.timeseries(req.user.orgId ?? null, n, ids);
  }

  /**
   * Privileged callers (admin/DPO) may filter by any userIds (team filter).
   * Everyone else is pinned server-side to their own attribution ids — the
   * client-supplied filter is ignored, so a `user` only ever sees their own data.
   */
  private async scopedIds(
    req: AuthenticatedRequest,
    userIds?: string,
  ): Promise<string[] | null> {
    if (isPrivileged(req.user.role)) {
      return userIds ? userIds.split(',').map((s) => s.trim()).filter(Boolean) : null;
    }
    return this.analytics.resolveSelfIds(req.user.orgId ?? null, req.user.email ?? null);
  }

  /** Per-user drill-down target: own id for non-privileged callers (else a no-match sentinel). */
  private async scopedUserId(req: AuthenticatedRequest, requested: string): Promise<string> {
    if (isPrivileged(req.user.role)) return requested;
    const mine = await this.analytics.resolveSelfIds(req.user.orgId ?? null, req.user.email ?? null);
    return mine[0] ?? '__none__';
  }

  /** Classement d'usage par utilisateur — dashboard Users. JWT requis. */
  @Get('users')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-user usage breakdown (events, cost, tokens, CO2, models, shadow)' })
  async usersBreakdown(@Req() req: AuthenticatedRequest) {
    return this.analytics.usersBreakdown(req.user.orgId ?? null);
  }

  /** Répartition approved/shadow/unknown — donut Users. JWT requis. */
  @Get('tool-status')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Tool-status split (approved / shadow / unknown)' })
  async toolStatus(@Req() req: AuthenticatedRequest) {
    return this.analytics.toolStatusBreakdown(req.user.orgId ?? null);
  }

  /** Classement d'usage par modèle — dashboard Models. JWT requis. */
  @Get('models')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-model usage (requests, users, cost, tokens, CO2, latency, shadow)' })
  async modelsBreakdown(@Req() req: AuthenticatedRequest) {
    return this.analytics.modelsBreakdown(req.user.orgId ?? null);
  }

  /** Tendance d'usage par modèle et par jour — multi-lignes Models. JWT requis. */
  @Get('models/timeseries')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-model daily usage trend over the last N days' })
  async modelsTimeseries(@Req() req: AuthenticatedRequest, @Query('days') days?: string) {
    const n = Math.min(Math.max(Number(days) || 30, 1), 365);
    return this.analytics.modelsTimeseries(req.user.orgId ?? null, n);
  }

  /** Récapitulatif risque (shadow AI, classification). JWT requis. */
  @Get('risk/summary')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Risk summary (shadow AI counts, cost, users, hosts, classification)' })
  async riskSummary(@Req() req: AuthenticatedRequest) {
    return this.analytics.riskSummary(req.user.orgId ?? null);
  }

  /** Destinations shadow (hôtes non approuvés). JWT requis. */
  @Get('risk/shadow-hosts')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Unapproved (shadow) destination hosts' })
  async shadowHosts(@Req() req: AuthenticatedRequest) {
    return this.analytics.shadowHosts(req.user.orgId ?? null);
  }

  /** Utilisateurs avec usage shadow. JWT requis. */
  @Get('risk/shadow-users')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Users with shadow-AI usage (offenders)' })
  async shadowUsers(@Req() req: AuthenticatedRequest) {
    return this.analytics.shadowUsers(req.user.orgId ?? null);
  }

  /** Accès approuvé vs shadow par fournisseur (off-channel). JWT requis. */
  @Get('risk/by-provider')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Approved vs shadow access per provider (off-channel usage)' })
  async riskByProvider(@Req() req: AuthenticatedRequest) {
    return this.analytics.riskByProvider(req.user.orgId ?? null);
  }

  /** Tendance du risque par jour. JWT requis. */
  @Get('risk/timeseries')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Daily approved/shadow/unknown counts over the last N days' })
  async riskTimeseries(@Req() req: AuthenticatedRequest, @Query('days') days?: string) {
    const n = Math.min(Math.max(Number(days) || 30, 1), 365);
    return this.analytics.riskTimeseries(req.user.orgId ?? null, n);
  }

  /** Classement utilisateurs par usage personnel/sensible — dashboard Prompts. JWT requis. */
  @Get('prompt-users')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-user personal/sensitive prompt leaderboard' })
  async promptUsers(@Req() req: AuthenticatedRequest) {
    return this.analytics.promptUsers(req.user.orgId ?? null);
  }

  /** Fréquence des catégories de données sensibles — dashboard Prompts. JWT requis. */
  @Get('prompt-categories')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Sensitive data-category frequency (pii / financial / credentials …)' })
  async promptCategories(@Req() req: AuthenticatedRequest) {
    return this.analytics.sensitiveCategories(req.user.orgId ?? null);
  }

  /** Détail des modèles utilisés par un utilisateur (drill-down dashboard Users). JWT requis. */
  @Get('users/:userId/models')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-model usage for a single user (count, cost, tokens)' })
  async userModels(@Req() req: AuthenticatedRequest, @Param('userId') userId: string) {
    return this.analytics.userModels(req.user.orgId ?? null, await this.scopedUserId(req, userId));
  }

  /** Destinations shadow utilisées par un utilisateur (drill-down Risk). JWT requis. */
  @Get('users/:userId/shadow-hosts')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-host shadow usage for a single user (count, tokens exposed, cost)' })
  async userShadowHosts(@Req() req: AuthenticatedRequest, @Param('userId') userId: string) {
    return this.analytics.userShadowHosts(req.user.orgId ?? null, await this.scopedUserId(req, userId));
  }
}
