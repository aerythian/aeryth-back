import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiProvider } from '../entities/ai-provider.entity';
import { AiModel } from '../entities/ai-model.entity';
import { ModelPricing } from '../entities/model-pricing.entity';
import { OrganizationProviderPolicy } from '../entities/organization-provider-policy.entity';
import { OrganizationModelPolicy } from '../entities/organization-model-policy.entity';
import { CatalogService } from './catalog.service';
import { PricingService } from './pricing.service';
import { CatalogController } from './catalog.controller';

/** Catalogue dynamique providers/modèles + tarifs (remplace le hardcode du proxy/pricing.util). */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      AiProvider,
      AiModel,
      ModelPricing,
      OrganizationProviderPolicy,
      OrganizationModelPolicy,
    ]),
  ],
  providers: [CatalogService, PricingService],
  controllers: [CatalogController],
  exports: [CatalogService, PricingService],
})
export class CatalogModule {}
