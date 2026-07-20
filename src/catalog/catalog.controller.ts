import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { IngestTokenGuard } from '../common/ingest-token.guard';
import { Public } from '../auth/public.decorator';
import { Roles } from '../auth/roles.decorator';
import { UserRole } from '../entities/user.entity';
import { CatalogService } from './catalog.service';
import { PricingService } from './pricing.service';
import { CreateProviderDto, UpdateProviderDto } from './dto/provider.dto';
import { CreateModelDto, UpdateModelDto } from './dto/model.dto';
import { UpdatePricingDto } from './dto/pricing.dto';

@ApiTags('catalog')
@Controller('catalog')
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly pricing: PricingService,
  ) {}

  /** Poll proxy → catalogue effectif (token partagé, comme /analytics/mode). */
  @Get()
  @Public()
  @UseGuards(IngestTokenGuard)
  @ApiOperation({ summary: 'Effective catalog for the proxy (providers + models)' })
  getCatalog() {
    return this.catalog.getCatalog();
  }

  // TODO(tenant-catalog): providers, models, and pricing are global tables while
  // this controller authorizes organization admins/DPOs. Do not expose these
  // mutation endpoints in the customer console until catalog ownership is either
  // tenant-scoped or restricted to a dedicated platform-admin role.
  // --- gestion (admin/DPO) ---
  @Get('providers')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'List providers' })
  listProviders() {
    return this.catalog.listProviders();
  }

  @Post('providers')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Add a provider' })
  createProvider(@Body() dto: CreateProviderDto) {
    return this.catalog.createProvider(dto);
  }

  @Patch('providers/:id')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Update / check-uncheck a provider (approved)' })
  updateProvider(@Param('id') id: string, @Body() dto: UpdateProviderDto) {
    return this.catalog.updateProvider(id, dto);
  }

  @Delete('providers/:id')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Remove a provider' })
  deleteProvider(@Param('id') id: string) {
    return this.catalog.deleteProvider(id);
  }

  @Get('models')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'List models' })
  listModels() {
    return this.catalog.listModels();
  }

  @Post('models')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Add a model entry' })
  createModel(@Body() dto: CreateModelDto) {
    return this.catalog.createModel(dto);
  }

  @Patch('models/:id')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Update / check-uncheck a model (approved)' })
  updateModel(@Param('id') id: string, @Body() dto: UpdateModelDto) {
    return this.catalog.updateModel(id, dto);
  }

  @Delete('models/:id')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Remove a model entry' })
  deleteModel(@Param('id') id: string) {
    return this.catalog.deleteModel(id);
  }

  // --- tarifs token + CO2 ---
  @Get('pricing')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'List per-model pricing (USD/token) + CO2 factor' })
  listPricing() {
    return this.pricing.listPricing();
  }

  @Post('pricing/sync')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Resync token prices from OpenRouter /models' })
  syncPricing() {
    return this.pricing.sync();
  }

  @Patch('pricing/:model')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Override price/CO2 for a model (marks it manual)' })
  updatePricing(@Param('model') model: string, @Body() dto: UpdatePricingDto) {
    return this.pricing.upsertManual(model, {
      ...(dto.priceIn != null ? { priceIn: String(dto.priceIn) } : {}),
      ...(dto.priceOut != null ? { priceOut: String(dto.priceOut) } : {}),
      ...(dto.co2Per1k != null ? { co2Per1k: String(dto.co2Per1k) } : {}),
    });
  }
}
