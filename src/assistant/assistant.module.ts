import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsageEvent } from '../entities/usage-event.entity';
import { RawPrompt } from '../entities/raw-prompt.entity';
import { AiModule } from '../ai/ai.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { ContentModule } from '../content/content.module';
import { AssistantService } from './assistant.service';
import { AssistantController } from './assistant.controller';
import { SqlService } from './sql.service';

/**
 * Module feuille: consomme Ai (Gemini + function-calling), Analytics (query_usage + mode),
 * Content (embedding + pgvector). Rien ne l'importe → pas de cycle de modules.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([UsageEvent, RawPrompt]),
    AiModule,
    AnalyticsModule,
    ContentModule,
  ],
  providers: [AssistantService, SqlService],
  controllers: [AssistantController],
})
export class AssistantModule {}
