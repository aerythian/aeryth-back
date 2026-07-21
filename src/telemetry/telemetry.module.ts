import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TelemetryConnector } from '../entities/telemetry-connector.entity';
import { TelemetryDelivery } from '../entities/telemetry-delivery.entity';
import { OtlpHttpDriver } from './otlp-http.driver';
import { TelemetryController } from './telemetry.controller';
import { TelemetryService } from './telemetry.service';

@Module({
  imports: [TypeOrmModule.forFeature([TelemetryConnector, TelemetryDelivery])],
  providers: [TelemetryService, OtlpHttpDriver],
  controllers: [TelemetryController],
  exports: [TelemetryService],
})
export class TelemetryModule {}
