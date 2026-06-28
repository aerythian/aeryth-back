import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { UserRole } from '../entities/user.entity';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { OrgService } from './org.service';
import { CreateKeyDto, CreateWorkspaceDto, InviteMemberDto, MoveMemberDto, SetPlanDto, SetRoleDto } from './dto';

/**
 * Console self-serve : Account (org) -> Workspace -> Ingestion key + Members (PRD §3ter.3).
 * Tout est scopé par l'account du JWT (req.user). Le quota vit sur l'account.
 *
 * Administration de l'org : réservé aux rôles admin/DPO (RolesGuard).
 */
@ApiTags('org')
@ApiBearerAuth()
@ApiCookieAuth('auth-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.DPO)
@Controller()
export class OrgController {
  constructor(private readonly org: OrgService) {}

  // --- account / plan -------------------------------------------------------

  @Get('accounts')
  @ApiOperation({ summary: 'Get current account (org) + quota' })
  account(@Req() req: AuthenticatedRequest) {
    return this.org.getAccountForUser(req.user.userId);
  }

  @Patch('accounts/plan')
  @ApiOperation({ summary: 'Change the account plan (demo upsell)' })
  setPlan(@Req() req: AuthenticatedRequest, @Body() dto: SetPlanDto) {
    return this.org.setPlan(req.user.userId, dto.plan);
  }

  // --- workspaces -----------------------------------------------------------

  @Get('workspaces')
  @ApiOperation({ summary: 'List workspaces of the current account' })
  listWorkspaces(@Req() req: AuthenticatedRequest) {
    return this.org.listWorkspaces(req.user.userId);
  }

  @Post('workspaces')
  @ApiOperation({ summary: 'Create a workspace in the current account' })
  createWorkspace(@Req() req: AuthenticatedRequest, @Body() dto: CreateWorkspaceDto) {
    return this.org.createWorkspace(req.user.userId, dto.name);
  }

  @Get('workspaces/:id')
  @ApiOperation({ summary: 'Get one workspace (scoped to account)' })
  getWorkspace(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.org.getWorkspace(req.user.userId, id);
  }

  @Delete('workspaces/:id')
  @ApiOperation({ summary: 'Delete a team (workspace). Refused if it still has members or active keys.' })
  deleteWorkspace(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.org.deleteWorkspace(req.user.userId, id);
  }

  // --- ingestion keys -------------------------------------------------------

  @Get('workspaces/:id/keys')
  @ApiOperation({ summary: 'List ingestion keys of a workspace' })
  listKeys(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.org.listKeys(req.user.userId, id);
  }

  @Post('workspaces/:id/keys')
  @ApiOperation({ summary: 'Mint an ingestion key — secret returned ONCE + install command' })
  createKey(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: CreateKeyDto) {
    return this.org.createKey(req.user.userId, id, dto.label ?? '', dto.memberId ?? null, dto.openRouterKey ?? null);
  }

  @Delete('keys/:id')
  @ApiOperation({ summary: 'Revoke an ingestion key' })
  revokeKey(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.org.revokeKey(req.user.userId, id);
  }

  // --- members --------------------------------------------------------------

  @Get('members')
  @ApiOperation({ summary: 'List all members of the account (with their team/workspace)' })
  listMembers(@Req() req: AuthenticatedRequest) {
    return this.org.listMembers(req.user.userId);
  }

  @Get('workspaces/:id/members')
  @ApiOperation({ summary: 'List members of one team (workspace)' })
  listWorkspaceMembers(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.org.listWorkspaceMembers(req.user.userId, id);
  }

  @Post('members')
  @ApiOperation({ summary: 'Invite a member into a team (workspace)' })
  invite(@Req() req: AuthenticatedRequest, @Body() dto: InviteMemberDto) {
    return this.org.inviteMember(req.user.userId, dto.email, dto.role, dto.workspaceId);
  }

  @Patch('members/:id')
  @ApiOperation({ summary: 'Change a member role' })
  setRole(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: SetRoleDto) {
    return this.org.setMemberRole(req.user.userId, id, dto.role);
  }

  @Patch('members/:id/team')
  @ApiOperation({ summary: 'Move a member to another team (workspace)' })
  moveMember(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: MoveMemberDto) {
    return this.org.moveMember(req.user.userId, id, dto.workspaceId ?? null);
  }

  @Delete('members/:id')
  @ApiOperation({ summary: 'Remove a member' })
  remove(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.org.removeMember(req.user.userId, id);
  }
}
