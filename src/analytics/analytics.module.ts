import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsageEvent } from '../entities/usage-event.entity';
import { ProcessingPolicy } from '../entities/processing-policy.entity';
import { Member } from '../entities/member.entity';
import { IngestionKey } from '../entities/ingestion-key.entity';
import { AnalyticsService } from './analytics.service';
import { ModeService } from './mode.service';
import { AnalyticsController } from './analytics.controller';
import { IngestionController } from './ingestion.controller';
import { AiModule } from '../ai/ai.module';
import { CatalogModule } from '../catalog/catalog.module';

@Module({
  // IngestionKey: le repository dont IngestionKeyGuard a besoin pour résoudre la clé.
  imports: [TypeOrmModule.forFeature([UsageEvent, ProcessingPolicy, Member, IngestionKey]), AiModule, CatalogModule],
  providers: [AnalyticsService, ModeService],
  controllers: [AnalyticsController, IngestionController],
  exports: [ModeService, AnalyticsService],
})
export class AnalyticsModule {}
