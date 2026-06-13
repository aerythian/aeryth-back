import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { DashboardService } from './dashboard.service';

/**
 * API de présentation pour le dashboard frontend (lecture seule, shapes frontend/lib/types.ts).
 * Distincte d'AnalyticsController (ingestion proxy + gouvernance). JWT requis.
 */
@ApiTags('dashboard')
@ApiBearerAuth()
@ApiCookieAuth('auth-token')
@Controller('dashboard')
@UseGuards(JwtAuthGuard)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('stats')
  @ApiOperation({ summary: 'KPI cards (active users, prompts, conversations, models, risk)' })
  stats(@Query('days') days?: string) {
    return this.dashboard.stats(this.days(days));
  }

  @Get('usage')
  @ApiOperation({ summary: 'Daily usage series (prompts, conversations, users, tokens)' })
  usage(@Query('days') days?: string) {
    return this.dashboard.usage(this.days(days));
  }

  @Get('models')
  @ApiOperation({ summary: 'Per-model distribution with share + daily trend sparkline' })
  models(@Query('days') days?: string) {
    return this.dashboard.models(this.days(days));
  }

  @Get('top-users')
  @ApiOperation({ summary: 'Top users by prompt volume, enriched from the users table' })
  topUsers(@Query('days') days?: string, @Query('limit') limit?: string) {
    return this.dashboard.topUsers(this.days(days), limit ? Number(limit) : 10);
  }

  private days(v?: string): number {
    const n = v ? Number(v) : 30;
    return Number.isFinite(n) && n > 0 ? n : 30;
  }
}
