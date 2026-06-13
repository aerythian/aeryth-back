import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiProvider } from '../entities/ai-provider.entity';
import { AiModel } from '../entities/ai-model.entity';
import { CatalogService } from './catalog.service';
import { CatalogController } from './catalog.controller';

/** Catalogue dynamique providers/modèles (remplace le hardcode du proxy). */
@Module({
  imports: [TypeOrmModule.forFeature([AiProvider, AiModel])],
  providers: [CatalogService],
  controllers: [CatalogController],
})
export class CatalogModule {}
