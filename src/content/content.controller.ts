import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { IngestTokenGuard } from '../common/ingest-token.guard';
import { ContentService } from './content.service';
import { ClassifyDto } from './dto/classify.dto';

@ApiTags('content')
@Controller('content')
export class ContentController {
  constructor(private readonly content: ContentService) {}

  /**
   * Réception du prompt complet (proxy → backend, MODE FULL).
   * Token partagé. Le service refuse si le mode effectif est rgpd (défense en profondeur).
   */
  @Post('classify')
  @HttpCode(202)
  @UseGuards(IngestTokenGuard)
  @ApiOperation({ summary: 'Classify prompt content (full mode): embedding→pgvector, raw→encrypted Postgres' })
  async classify(@Body() dto: ClassifyDto): Promise<{ classification: string; stored: boolean }> {
    return this.content.classifyAndStore(dto);
  }
}
