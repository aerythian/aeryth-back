import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { IngestTokenGuard } from '../common/ingest-token.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PrivilegedGuard } from '../common/privileged.guard';
import { CatalogService } from './catalog.service';
import { CreateProviderDto, UpdateProviderDto } from './dto/provider.dto';
import { CreateModelDto, UpdateModelDto } from './dto/model.dto';

@ApiTags('catalog')
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /** Poll proxy → catalogue effectif (token partagé, comme /analytics/mode). */
  @Get()
  @UseGuards(IngestTokenGuard)
  @ApiOperation({ summary: 'Effective catalog for the proxy (providers + models)' })
  getCatalog() {
    return this.catalog.getCatalog();
  }

  // --- gestion (admin/DPO) ---
  @Get('providers')
  @UseGuards(JwtAuthGuard, PrivilegedGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'List providers' })
  listProviders() {
    return this.catalog.listProviders();
  }

  @Post('providers')
  @UseGuards(JwtAuthGuard, PrivilegedGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Add a provider' })
  createProvider(@Body() dto: CreateProviderDto) {
    return this.catalog.createProvider(dto);
  }

  @Patch('providers/:id')
  @UseGuards(JwtAuthGuard, PrivilegedGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Update / check-uncheck a provider (approved)' })
  updateProvider(@Param('id') id: string, @Body() dto: UpdateProviderDto) {
    return this.catalog.updateProvider(id, dto);
  }

  @Delete('providers/:id')
  @UseGuards(JwtAuthGuard, PrivilegedGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Remove a provider' })
  deleteProvider(@Param('id') id: string) {
    return this.catalog.deleteProvider(id);
  }

  @Get('models')
  @UseGuards(JwtAuthGuard, PrivilegedGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'List models' })
  listModels() {
    return this.catalog.listModels();
  }

  @Post('models')
  @UseGuards(JwtAuthGuard, PrivilegedGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Add a model entry' })
  createModel(@Body() dto: CreateModelDto) {
    return this.catalog.createModel(dto);
  }

  @Patch('models/:id')
  @UseGuards(JwtAuthGuard, PrivilegedGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Update / check-uncheck a model (approved)' })
  updateModel(@Param('id') id: string, @Body() dto: UpdateModelDto) {
    return this.catalog.updateModel(id, dto);
  }

  @Delete('models/:id')
  @UseGuards(JwtAuthGuard, PrivilegedGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Remove a model entry' })
  deleteModel(@Param('id') id: string) {
    return this.catalog.deleteModel(id);
  }
}
