import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { IngestTokenGuard } from '../common/ingest-token.guard';
import { Public } from '../auth/public.decorator';
import { Roles } from '../auth/roles.decorator';
import { UserRole } from '../entities/user.entity';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { ContentService } from './content.service';
import { ClassifyDto } from './dto/classify.dto';
import { SearchDto } from './dto/search.dto';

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
  @Public()
  @UseGuards(IngestTokenGuard)
  @ApiOperation({ summary: 'Classify prompt content (full mode): embedding→pgvector, raw→encrypted Postgres' })
  async classify(@Body() dto: ClassifyDto): Promise<{
    classification: string;
    riskLevel: string | null;
    sensitivityScore: number | null;
    categories: string[] | null;
    judge: 'llm' | 'regex';
    stored: boolean;
  }> {
    return this.content.classifyAndStore(dto);
  }

  /**
   * Recherche sémantique sur les prompts capturés (pgvector). Accès DPO/audit. JWT requis.
   */
  @Post('search')
  @HttpCode(200)
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Semantic search over captured prompts (pgvector, DPO/audit access)' })
  async search(@Body() dto: SearchDto, @Req() req: AuthenticatedRequest) {
    // Cloisonnement multi-tenant: la recherche est bornée à l'org du JWT.
    return this.content.semanticSearch(dto.query, dto.k ?? 10, dto.userId ?? null, req.user.orgId ?? null);
  }

  /**
   * Liste des derniers prompts DÉCHIFFRÉS (accès DPO/audit — sensible). JWT requis.
   */
  @Get('raw')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'List decrypted raw prompts (DPO/audit access)' })
  async listRaw(@Req() req: AuthenticatedRequest, @Query('limit') limit?: string) {
    return this.content.listRaw(req.user.orgId, req.user.userId, limit ? Number(limit) : 20);
  }

  /** Un prompt déchiffré par eventRef (accès DPO/audit). JWT requis. */
  @Get('raw/:eventRef')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Read one decrypted raw prompt by eventRef (DPO/audit access)' })
  async readRaw(@Req() req: AuthenticatedRequest, @Param('eventRef') eventRef: string) {
    const row = await this.content.readRaw(req.user.orgId, req.user.userId, eventRef);
    if (!row) throw new NotFoundException('prompt non trouvé');
    return row;
  }
}
