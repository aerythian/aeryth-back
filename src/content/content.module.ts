import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RawPrompt } from '../entities/raw-prompt.entity';
import { RawPromptAccess } from '../entities/raw-prompt-access.entity';
import { UsageEvent } from '../entities/usage-event.entity';
import { ContentService } from './content.service';
import { ContentController } from './content.controller';
import { EmbeddingService } from './embedding.service';
import { VectorService } from './vector.service';
import { AnalyticsModule } from '../analytics/analytics.module';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [TypeOrmModule.forFeature([RawPrompt, RawPromptAccess, UsageEvent]), AnalyticsModule, AiModule],
  providers: [ContentService, EmbeddingService, VectorService],
  controllers: [ContentController],
  exports: [EmbeddingService, VectorService],
})
export class ContentModule {}
