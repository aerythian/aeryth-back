import {
  Controller,
  Post,
  Get,
  Delete,
  Body,
  Param,
  Req,
  UseGuards,
  Res,
  HttpCode,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { AiService } from './ai.service';
import { UsersService } from '../users/users.service';
import { KeysService, ApiKeyView } from './keys.service';
import { ChatDto } from './dto/chat.dto';
import { ProvisionKeyDto } from './dto/provision-key.dto';
import { AddKeyDto } from './dto/add-key.dto';

@ApiTags('ai')
@ApiBearerAuth()
@ApiCookieAuth('auth-token')
@Controller('ai')
@UseGuards(JwtAuthGuard)
export class AiController {
  constructor(
    private readonly aiService: AiService,
    private readonly keysService: KeysService,
    private readonly usersService: UsersService,
  ) {}

  @Post('chat')
  @ApiOperation({ summary: 'Single-shot AI response' })
  async chat(@Body() dto: ChatDto): Promise<{ response: string }> {
    const response = await this.aiService.chat(dto.files, dto.query, dto.context);
    return { response };
  }

  @Post('stream')
  @ApiOperation({ summary: 'Streaming AI response (SSE) — chunks as text/event-stream' })
  async stream(@Body() dto: ChatDto, @Res() res: Response): Promise<void> {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    try {
      for await (const chunk of this.aiService.chatStream(dto.files, dto.query, dto.context)) {
        res.write(`data: ${JSON.stringify({ chunk })}\n\n`);
      }
      res.write('data: [DONE]\n\n');
    } finally {
      res.end();
    }
  }

  // --- API key management (self-service, bound to the JWT identity) ---

  @Post('keys/provision')
  @HttpCode(201)
  @ApiOperation({ summary: 'Provision a new OpenRouter key for the current employee (secret returned once)' })
  async provisionKey(
    @Body() dto: ProvisionKeyDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ key: string } & ApiKeyView> {
    const user = await this.usersService.findById(req.user.userId);
    return this.keysService.provision(user, dto, req.user.userId);
  }

  @Post('keys')
  @HttpCode(201)
  @ApiOperation({ summary: 'Register an external (BYOK) API key bound to the current employee' })
  async addKey(@Body() dto: AddKeyDto, @Req() req: AuthenticatedRequest): Promise<ApiKeyView> {
    const user = await this.usersService.findById(req.user.userId);
    return this.keysService.addExternal(user, dto, req.user.userId);
  }

  @Get('keys')
  @ApiOperation({ summary: "List the current employee's API keys (metadata only, no secrets)" })
  async listKeys(@Req() req: AuthenticatedRequest): Promise<ApiKeyView[]> {
    return this.keysService.list(req.user.userId);
  }

  @Delete('keys/:id')
  @ApiOperation({ summary: 'Revoke one of the current employee\'s API keys' })
  async revokeKey(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ ok: true }> {
    await this.keysService.revoke(id, req.user.userId);
    return { ok: true };
  }
}
