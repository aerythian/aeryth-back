import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsageEvent } from '../entities/usage-event.entity';
import { User } from '../entities/user.entity';
import { DashboardService } from './dashboard.service';
import { DashboardController } from './dashboard.controller';

/**
 * Lecture/présentation pour le frontend. Indépendant d'AnalyticsModule (écriture/ingestion).
 * Lit les mêmes tables (usage_events, users) mais via ses propres requêtes mises en forme UI.
 */
@Module({
  imports: [TypeOrmModule.forFeature([UsageEvent, User])],
  providers: [DashboardService],
  controllers: [DashboardController],
})
export class DashboardModule {}
