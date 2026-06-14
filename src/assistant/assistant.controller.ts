import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { AssistantService } from './assistant.service';
import { AskDto } from './dto/ask.dto';
import { ChatDto } from './dto/chat.dto';

@ApiTags('ai')
@ApiBearerAuth()
@ApiCookieAuth('auth-token')
@Controller('ai')
@UseGuards(JwtAuthGuard)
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
  @ApiOperation({
    summary: 'Chat to your data — agent with read-only SQL → semantic-search fallback, can emit chart specs',
  })
  async chat(@Body() dto: ChatDto, @Req() req: AuthenticatedRequest) {
    return this.assistant.chat(req.user, dto.question, dto.history ?? []);
  }

  @Get('insights/recommendations')
  @ApiOperation({ summary: 'AI-generated governance recommendations from aggregated metrics' })
  async recommendations(@Req() req: AuthenticatedRequest) {
    return this.assistant.recommendations(req.user.orgId ?? null);
  }
}
