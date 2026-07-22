import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { AnalyticsService } from './analytics.service';
import { IngestKeyEventDto } from './dto/ingest-key-event.dto';
import { IngestionKeyGuard, IngestionKeyRequest } from '../common/ingestion-key.guard';
import { Public } from '../auth/public.decorator';

/**
 * Self-serve ingestion per key (OSS relay). Contract: `POST /v1/w/{ws}/{key}/events`,
 * secret as Bearer. Global `api` prefix → real path `/api/v1/w/{ws}/{key}/events`.
 */
@ApiTags('ingestion')
@Controller('v1/w')
export class IngestionController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Post(':workspaceId/:keyId/events')
  @HttpCode(202)
  // The relay has no session: without @Public(), the global JwtAuthGuard rejects with a
  // 401 BEFORE IngestionKeyGuard ever sees the key — OSS ingestion would never get through.
  @Public()
  @UseGuards(IngestionKeyGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Ingest a usage event from the OSS relay (per-key auth, metadata only)' })
  async ingest(
    @Req() req: IngestionKeyRequest,
    @Body() dto: IngestKeyEventDto,
  ): Promise<{ ok: true }> {
    await this.analytics.ingestFromKey(req.ingestionKey, dto);
    return { ok: true };
  }
}
