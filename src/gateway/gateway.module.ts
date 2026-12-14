import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AnalyticsModule } from '../analytics/analytics.module';
import { GatewayAccessKey, GatewayEvent, GatewayRoute } from '../entities/gateway.entity';
import { GatewayController, InferenceController } from './gateway.controller';
import { GatewayConnectors } from './gateway-connectors';
import { GatewayService } from './gateway.service';

@Module({
  imports: [TypeOrmModule.forFeature([GatewayRoute, GatewayAccessKey, GatewayEvent]), AnalyticsModule],
  controllers: [GatewayController, InferenceController],
  providers: [GatewayConnectors, GatewayService],
  exports: [GatewayService],
})
export class GatewayModule {}
