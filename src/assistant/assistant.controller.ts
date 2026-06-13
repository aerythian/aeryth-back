import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiCookieAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { AssistantService } from './assistant.service';
import { AskDto } from './dto/ask.dto';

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
}
