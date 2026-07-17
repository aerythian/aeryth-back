import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { DashboardService } from './dashboard.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { isPrivileged } from '../auth/roles.decorator';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';

/**
 * API de présentation pour le dashboard frontend (lecture seule, shapes frontend/lib/types.ts).
 * Distincte d'AnalyticsController (ingestion proxy + gouvernance). Authentifié (JwtAuthGuard global).
 */
@ApiTags('dashboard')
@ApiBearerAuth()
@ApiCookieAuth('auth-token')
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly analytics: AnalyticsService,
  ) {}

  @Get('stats')
  @ApiOperation({ summary: 'KPI cards (active users, prompts, conversations, models, risk)' })
  async stats(@Req() req: AuthenticatedRequest, @Query('days') days?: string) {
    return this.dashboard.stats(this.days(days), req.user.orgId, await this.userIds(req));
  }

  @Get('usage')
  @ApiOperation({ summary: 'Daily usage series (prompts, conversations, users, tokens)' })
  async usage(@Req() req: AuthenticatedRequest, @Query('days') days?: string) {
    return this.dashboard.usage(this.days(days), req.user.orgId, await this.userIds(req));
  }

  @Get('models')
  @ApiOperation({ summary: 'Per-model distribution with share + daily trend sparkline' })
  async models(@Req() req: AuthenticatedRequest, @Query('days') days?: string) {
    return this.dashboard.models(this.days(days), req.user.orgId, await this.userIds(req));
  }

  @Get('top-users')
  @ApiOperation({ summary: 'Top users by prompt volume, enriched from the users table' })
  async topUsers(@Req() req: AuthenticatedRequest, @Query('days') days?: string, @Query('limit') limit?: string) {
    return this.dashboard.topUsers(this.days(days), limit ? Number(limit) : 10, req.user.orgId, await this.userIds(req));
  }

  private days(v?: string): number {
    const n = v ? Number(v) : 30;
    return Number.isFinite(n) && n > 0 ? n : 30;
  }

  private userIds(req: AuthenticatedRequest): Promise<string[] | null> {
    if (isPrivileged(req.user.role)) return Promise.resolve(null);
    return this.analytics.resolveSelfIds(req.user.orgId, req.user.email);
  }
}
