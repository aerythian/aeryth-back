import { Body, Controller, Get, Post, Req, Res } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import type { Response } from 'express';
import { Roles } from '../auth/roles.decorator';
import { UserRole } from '../entities/user.entity';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { AssistantService } from './assistant.service';
import { AskDto } from './dto/ask.dto';
import { ChatDto } from './dto/chat.dto';

@ApiTags('ai')
@ApiBearerAuth()
@ApiCookieAuth('auth-token')
@Controller('ai')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Post('ask')
  @ApiOperation({
    summary:
      'Ask the data assistant — grounds answers in usage metadata (always) and prompt RAG (DPO/admin + full mode only)',
  })
  async ask(@Body() dto: AskDto, @Req() req: AuthenticatedRequest) {
    return this.assistant.ask(req.user, dto.question);
  }

  @Post('insights/chat')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiOperation({
    summary: 'Chat to your data — organization-scoped analytics with optional semantic search, can emit chart specs',
  })
  async chat(@Body() dto: ChatDto, @Req() req: AuthenticatedRequest) {
    return this.assistant.chat(req.user, dto.question, dto.history ?? []);
  }

  @Post('dashboard/chat')
  @ApiOperation({ summary: 'Ask the dashboard assistant about usage visible to the caller' })
  async dashboardChat(@Body() dto: ChatDto, @Req() req: AuthenticatedRequest) {
    return this.assistant.dashboardChat(req.user, dto.question, dto.history ?? []);
  }

  @Post('dashboard/chat/stream')
  @ApiOperation({ summary: 'Stream the dashboard answer as newline-delimited JSON' })
  async dashboardChatStream(@Body() dto: ChatDto, @Req() req: AuthenticatedRequest, @Res() res: Response) {
    const disconnect = new AbortController();
    const close = () => disconnect.abort();
    res.once('close', close);
    res.status(200).set({ 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const send = (event: object) => {
      if (!res.destroyed) res.write(`${JSON.stringify(event)}\n`);
    };
    try {
      const result = await this.assistant.dashboardChat(req.user, dto.question, dto.history ?? [], {
        onDelta: (delta) => send({ delta }),
        signal: disconnect.signal,
      });
      send({ result });
    } catch {
      send({ error: true });
    } finally {
      res.off('close', close);
      if (!res.destroyed) res.end();
    }
  }

  @Get('insights/recommendations')
  @Roles(UserRole.ADMIN, UserRole.DPO)
  @ApiOperation({ summary: 'AI-generated governance recommendations from aggregated metrics' })
  async recommendations(@Req() req: AuthenticatedRequest) {
    return this.assistant.recommendations(req.user.orgId ?? null);
  }
}
