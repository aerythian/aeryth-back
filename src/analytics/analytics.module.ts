import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsageEvent } from '../entities/usage-event.entity';
import { ProcessingPolicy } from '../entities/processing-policy.entity';
import { AnalyticsService } from './analytics.service';
import { ModeService } from './mode.service';
import { AnalyticsController } from './analytics.controller';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [TypeOrmModule.forFeature([UsageEvent, ProcessingPolicy]), AiModule],
  providers: [AnalyticsService, ModeService],
  controllers: [AnalyticsController],
  exports: [ModeService, AnalyticsService],
})
export class AnalyticsModule {}
