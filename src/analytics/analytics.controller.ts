import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { IngestTokenGuard } from '../common/ingest-token.guard';
import { Public } from '../auth/public.decorator';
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
  @Public()
  @UseGuards(IngestTokenGuard)
  @ApiOperation({ summary: 'Ingest a usage event (proxy → backend, metadata only)' })
  async ingest(@Body() dto: IngestEventDto): Promise<{ ok: true }> {
    await this.analytics.ingest(dto);
    return { ok: true };
  }

  /** Mode effectif — poll par le proxy (kill switch FR13). Token partagé. */
  @Get('mode')
  @Public()
  @UseGuards(IngestTokenGuard)
  @ApiOperation({ summary: 'Get effective processing mode (proxy polls this)' })
  async getMode(@Query('scope') scope?: string): Promise<{ mode: string }> {
    return { mode: await this.mode.getMode(scope ?? 'global') };
  }

  /** Global platform kill switch — infrastructure-only, never available to dashboard users. */
  @Post('mode')
  @Public()
  @UseGuards(IngestTokenGuard)
  @ApiOperation({ summary: 'Set the global processing kill switch (infrastructure only)' })
  async setGlobalMode(@Body() dto: SetModeDto): Promise<{ mode: string }> {
    const saved = await this.mode.setMode(dto, null);
    return { mode: saved.mode };
  }

  /** Politique de traitement de l'organisation — dashboard (DPO/admin). JWT requis. */
  @Get('processing-policy')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Get the authenticated organization processing policy' })
  async getProcessingPolicy(@Req() req: AuthenticatedRequest) {
    const policy = await this.mode.getPolicy(this.organizationScope(req));
    return policy
      ? this.processingPolicyResponse(policy)
      : { mode: 'rgpd', legalBasis: null, dpiaRef: null, cseInformed: false, updatedAt: null };
  }

  @Post('processing-policy')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Set the authenticated organization processing policy' })
  async setProcessingPolicy(@Body() dto: SetModeDto, @Req() req: AuthenticatedRequest) {
    const saved = await this.mode.setMode(dto, req.user.userId, this.organizationScope(req));
    return this.processingPolicyResponse(saved);
  }

  private organizationScope(req: AuthenticatedRequest): string {
    if (!req.user.orgId) throw new BadRequestException('An organization is required to manage processing policy.');
    return `org:${req.user.orgId}`;
  }

  private processingPolicyResponse(policy: { mode: string; legalBasis: string | null; dpiaRef: string | null; cseInformed: boolean; updatedAt: Date }) {
    return { mode: policy.mode, legalBasis: policy.legalBasis, dpiaRef: policy.dpiaRef, cseInformed: policy.cseInformed, updatedAt: policy.updatedAt };
  }

  /** Récapitulatif dashboard. JWT requis. */
  @Get('summary')
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Dashboard summary (cost, tokens, model mix, shadow AI). Optional team filter via userIds.' })
  async summary(@Req() req: AuthenticatedRequest, @Query('userIds') userIds?: string) {
    const ids = await this.scopedIds(req, userIds);
    return this.analytics.summary(req.user.orgId ?? null, ids);
  }

  /** Tendance d'usage par jour — graphe dashboard. JWT requis. */
  @Get('timeseries')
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
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-user usage breakdown (events, cost, tokens, CO2, models, shadow)' })
  async usersBreakdown(@Req() req: AuthenticatedRequest) {
    return this.analytics.usersBreakdown(req.user.orgId ?? null);
  }

  /** Répartition approved/shadow/unknown — donut Users. JWT requis. */
  @Get('tool-status')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Tool-status split (approved / shadow / unknown)' })
  async toolStatus(@Req() req: AuthenticatedRequest) {
    return this.analytics.toolStatusBreakdown(req.user.orgId ?? null);
  }

  /** Classement d'usage par modèle — dashboard Models. JWT requis. */
  @Get('models')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-model usage (requests, users, cost, tokens, CO2, latency, shadow)' })
  async modelsBreakdown(@Req() req: AuthenticatedRequest) {
    return this.analytics.modelsBreakdown(req.user.orgId ?? null);
  }

  @Get('evaluation')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Evaluate model usage, workloads and destinations from observed metadata' })
  async evaluation(
    @Req() req: AuthenticatedRequest,
    @Query('days') days?: string,
    @Query('workspaceId', new ParseUUIDPipe({ optional: true })) workspaceId?: string,
  ) {
    const range = days === '7' || days === '90' ? Number(days) : 30;
    return this.analytics.evaluateUsage(req.user.orgId ?? null, range, workspaceId ?? null);
  }

  /** Tendance d'usage par modèle et par jour — multi-lignes Models. JWT requis. */
  @Get('models/timeseries')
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
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Risk summary (shadow AI counts, cost, users, hosts, classification)' })
  async riskSummary(@Req() req: AuthenticatedRequest) {
    return this.analytics.riskSummary(req.user.orgId ?? null);
  }

  /** Destinations shadow (hôtes non approuvés). JWT requis. */
  @Get('risk/shadow-hosts')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Unapproved (shadow) destination hosts' })
  async shadowHosts(@Req() req: AuthenticatedRequest) {
    return this.analytics.shadowHosts(req.user.orgId ?? null);
  }

  /** Utilisateurs avec usage shadow. JWT requis. */
  @Get('risk/shadow-users')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Users with shadow-AI usage (offenders)' })
  async shadowUsers(@Req() req: AuthenticatedRequest) {
    return this.analytics.shadowUsers(req.user.orgId ?? null);
  }

  /** Accès approuvé, non approuvé et hors canal par fournisseur. JWT requis. */
  @Get('risk/by-provider')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Approved, unapproved, shadow and unknown access per provider' })
  async riskByProvider(@Req() req: AuthenticatedRequest) {
    return this.analytics.riskByProvider(req.user.orgId ?? null);
  }

  /** Accès approuvé, non approuvé et hors canal par modèle. JWT requis. */
  @Get('risk/by-model')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Approved, unapproved, shadow and unknown access per model' })
  async riskByModel(@Req() req: AuthenticatedRequest) {
    return this.analytics.riskByModel(req.user.orgId ?? null);
  }

  /** Tendance du risque par jour. JWT requis. */
  @Get('risk/timeseries')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Daily approved/unapproved/shadow/unknown counts over the last N days' })
  async riskTimeseries(@Req() req: AuthenticatedRequest, @Query('days') days?: string) {
    const n = Math.min(Math.max(Number(days) || 30, 1), 365);
    return this.analytics.riskTimeseries(req.user.orgId ?? null, n);
  }

  /** Classement utilisateurs par usage personnel/sensible — dashboard Prompts. JWT requis. */
  @Get('prompt-users')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-user personal/sensitive prompt leaderboard' })
  async promptUsers(@Req() req: AuthenticatedRequest) {
    return this.analytics.promptUsers(req.user.orgId ?? null);
  }

  /** Fréquence des catégories de données sensibles — dashboard Prompts. JWT requis. */
  @Get('prompt-categories')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Sensitive data-category frequency (pii / financial / credentials …)' })
  async promptCategories(@Req() req: AuthenticatedRequest) {
    return this.analytics.sensitiveCategories(req.user.orgId ?? null);
  }

  /** Détail des modèles utilisés par un utilisateur (drill-down dashboard Users). JWT requis. */
  @Get('users/:userId/models')
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-model usage for a single user (count, cost, tokens)' })
  async userModels(@Req() req: AuthenticatedRequest, @Param('userId') userId: string) {
    return this.analytics.userModels(req.user.orgId ?? null, await this.scopedUserId(req, userId));
  }

  /** Destinations shadow utilisées par un utilisateur (drill-down Risk). JWT requis. */
  @Get('users/:userId/shadow-hosts')
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Per-host shadow usage for a single user (count, tokens exposed, cost)' })
  async userShadowHosts(@Req() req: AuthenticatedRequest, @Param('userId') userId: string) {
    return this.analytics.userShadowHosts(req.user.orgId ?? null, await this.scopedUserId(req, userId));
  }
}
