import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiProvider } from '../entities/ai-provider.entity';
import { AiModel } from '../entities/ai-model.entity';
import { ModelPricing } from '../entities/model-pricing.entity';
import { CatalogService } from './catalog.service';
import { PricingService } from './pricing.service';
import { CatalogController } from './catalog.controller';

/** Catalogue dynamique providers/modèles + tarifs (remplace le hardcode du proxy/pricing.util). */
@Module({
  imports: [TypeOrmModule.forFeature([AiProvider, AiModel, ModelPricing])],
  providers: [CatalogService, PricingService],
  controllers: [CatalogController],
  exports: [PricingService],
})
export class CatalogModule {}
