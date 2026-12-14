import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpException, Param, ParseUUIDPipe, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { Public } from '../auth/public.decorator';
import { Roles } from '../auth/roles.decorator';
import { UserRole } from '../entities/user.entity';
import { GatewayKeyDto, GatewayRouteDto } from './dto/gateway.dto';
import { GatewayService } from './gateway.service';

function requirements(req: Request) {
  const residency = req.get('x-aeryth-residency');
  const sensitivity = req.get('x-aeryth-sensitivity');
  if ((residency && residency !== 'eu') || (sensitivity && sensitivity !== 'sensitive')) {
    throw new BadRequestException('Unsupported routing requirement');
  }
  return { euOnly: residency === 'eu', privateOnly: sensitivity === 'sensitive' };
}

@Controller('gateway')
@Roles(UserRole.ADMIN, UserRole.DPO)
export class GatewayController {
  constructor(private readonly gateway: GatewayService) {}

  @Get()
  configuration(@Req() req: AuthenticatedRequest) {
    return this.gateway.configuration(this.gateway.actor(req.user).orgId);
  }

  @Put('routes')
  saveRoute(@Req() req: AuthenticatedRequest, @Body() dto: GatewayRouteDto) {
    return this.gateway.saveRoute(this.gateway.actor(req.user).orgId, dto);
  }

  @Delete('routes/:alias')
  @HttpCode(204)
  removeRoute(@Req() req: AuthenticatedRequest, @Param('alias') alias: string) {
    return this.gateway.removeRoute(this.gateway.actor(req.user).orgId, alias);
  }

  @Post('keys')
  createKey(@Req() req: AuthenticatedRequest, @Body() dto: GatewayKeyDto) {
    return this.gateway.createKey(this.gateway.actor(req.user), dto.label);
  }

  @Delete('keys/:id')
  @HttpCode(204)
  revokeKey(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.gateway.revokeKey(this.gateway.actor(req.user).orgId, id);
  }

  @Get('activity')
  activity(@Req() req: AuthenticatedRequest, @Query('days') days: string | undefined) {
    const period = Math.min(30, Math.max(1, Math.floor(Number(days) || 7)));
    return this.gateway.activity(this.gateway.actor(req.user).orgId, period);
  }

  @Post('chat/completions')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  test(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>, @Res() res: Response) {
    return this.gateway.complete(this.gateway.actor(req.user), body, requirements(req), res);
  }
}

@Public()
@Controller('v1')
@UseGuards(ThrottlerGuard)
export class InferenceController {
  constructor(private readonly gateway: GatewayService) {}

  @Get('models')
  async models(@Req() req: Request, @Res() res: Response) {
    try {
      const actor = await this.gateway.authenticate(req.get('authorization'));
      res.json(await this.gateway.models(actor));
    } catch (error) {
      this.failure(res, error);
    }
  }

  @Post('chat/completions')
  async chat(@Req() req: Request, @Body() body: Record<string, unknown>, @Res() res: Response) {
    try {
      const actor = await this.gateway.authenticate(req.get('authorization'));
      await this.gateway.complete(actor, body, requirements(req), res);
    } catch (error) {
      this.failure(res, error);
    }
  }

  private failure(res: Response, error: unknown) {
    if (res.headersSent || res.destroyed) return;
    const status = error instanceof HttpException ? error.getStatus() : 500;
    const message = error instanceof HttpException ? error.message : 'Gateway request failed';
    res.status(status).json({ error: { message, type: status === 401 ? 'authentication_error' : 'invalid_request_error' } });
  }
}
