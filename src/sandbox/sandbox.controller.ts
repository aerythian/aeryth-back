import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { CreateSandboxDto, SandboxConfigDto, SandboxSecretDto, StartSandboxDto } from './dto/sandbox.dto';
import { SandboxService } from './sandbox.service';

@Controller('sandboxes')
export class SandboxController {
  constructor(private readonly sandbox: SandboxService) {}

  @Get()
  list(@Req() req: AuthenticatedRequest) {
    return this.sandbox.list(req.user);
  }

  @Post()
  create(@Req() req: AuthenticatedRequest, @Body() dto: CreateSandboxDto) {
    return this.sandbox.create(req.user, dto);
  }

  @Put(':id/config')
  @HttpCode(204)
  configure(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SandboxConfigDto) {
    return this.sandbox.configure(req.user, id, dto);
  }

  @Put(':id/secrets')
  @HttpCode(204)
  setSecret(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SandboxSecretDto) {
    return this.sandbox.setSecret(req.user, id, dto);
  }

  @Delete(':id/secrets/:name')
  @HttpCode(204)
  removeSecret(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('name') name: string) {
    return this.sandbox.removeSecret(req.user, id, name);
  }

  @Get(':id/runs')
  history(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.sandbox.history(req.user, id);
  }

  @Post(':id/runs')
  @HttpCode(202)
  start(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StartSandboxDto) {
    return this.sandbox.start(req.user, id, dto);
  }

  @Delete(':id/runs/active')
  stop(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.sandbox.stop(req.user, id);
  }
}
