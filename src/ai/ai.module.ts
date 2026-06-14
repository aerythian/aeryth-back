import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApiKey } from '../entities/api-key.entity';
import { UsersModule } from '../users/users.module';
import { AiService } from './ai.service';
import { AiController } from './ai.controller';
import { OpenRouterService } from './openrouter.service';
import { KeysService } from './keys.service';

@Module({
  imports: [TypeOrmModule.forFeature([ApiKey]), UsersModule],
  providers: [AiService, OpenRouterService, KeysService],
  controllers: [AiController],
  exports: [AiService, KeysService, OpenRouterService],
})
export class AiModule {}
