import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsageEvent } from '../entities/usage-event.entity';
import { ProcessingPolicy } from '../entities/processing-policy.entity';
import { Member } from '../entities/member.entity';
import { AnalyticsService } from './analytics.service';
import { ModeService } from './mode.service';
import { AnalyticsController } from './analytics.controller';
import { AiModule } from '../ai/ai.module';
import { CatalogModule } from '../catalog/catalog.module';
import { TelemetryModule } from '../telemetry/telemetry.module';

@Module({
  imports: [TypeOrmModule.forFeature([UsageEvent, ProcessingPolicy, Member]), AiModule, CatalogModule, TelemetryModule],
  providers: [AnalyticsService, ModeService],
  controllers: [AnalyticsController],
  exports: [ModeService, AnalyticsService],
})
export class AnalyticsModule {}
