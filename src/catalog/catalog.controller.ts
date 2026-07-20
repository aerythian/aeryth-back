import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { Public } from '../auth/public.decorator';
import { Roles } from '../auth/roles.decorator';
import { IngestTokenGuard } from '../common/ingest-token.guard';
import { UserRole } from '../entities/user.entity';
import { CatalogService } from './catalog.service';
import { UpdateApprovalDto } from './dto/approval.dto';

@ApiTags('catalog')
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /** Shared catalog metadata for infrastructure consumers. Never exposes tenant overrides. */
  @Get()
  @Public()
  @UseGuards(IngestTokenGuard)
  @ApiOperation({
    summary: 'Get shared provider/model catalog for infrastructure consumers',
  })
  getCatalog() {
    return this.catalog.getCatalog();
  }

  @Get('providers')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({
    summary: 'List providers with effective organization approval',
  })
  listProviders(@Req() req: AuthenticatedRequest) {
    return this.catalog.listProviders(this.organizationId(req));
  }

  @Patch('providers/:id')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Set an organization provider approval override' })
  updateProvider(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateApprovalDto,
  ) {
    return this.catalog.setProviderApproval(
      this.organizationId(req),
      req.user.userId,
      id,
      dto.approved,
    );
  }

  @Get('models')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'List models with effective organization approval' })
  listModels(@Req() req: AuthenticatedRequest) {
    return this.catalog.listModels(this.organizationId(req));
  }

  @Patch('models/:id')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiBearerAuth()
  @ApiCookieAuth('auth-token')
  @ApiOperation({ summary: 'Set an organization model approval override' })
  updateModel(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateApprovalDto,
  ) {
    return this.catalog.setModelApproval(
      this.organizationId(req),
      req.user.userId,
      id,
      dto.approved,
    );
  }

  private organizationId(req: AuthenticatedRequest): string {
    if (!req.user.orgId)
      throw new BadRequestException(
        'An organization is required to manage catalog policy.',
      );
    return req.user.orgId;
  }
}
