import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { AiModule } from './ai/ai.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { ContentModule } from './content/content.module';
import { AssistantModule } from './assistant/assistant.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { CatalogModule } from './catalog/catalog.module';
import { DevicesModule } from './devices/devices.module';
import { User } from './entities/user.entity';
import { UsageEvent } from './entities/usage-event.entity';
import { RawPrompt } from './entities/raw-prompt.entity';
import { ProcessingPolicy } from './entities/processing-policy.entity';
import { ApiKey } from './entities/api-key.entity';
import { Device } from './entities/device.entity';
import { KeyIdentity } from './devices/key-identity.entity';
import { AiProvider } from './entities/ai-provider.entity';
import { AiModel } from './entities/ai-model.entity';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env' }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get<string>('DB_HOST', 'localhost'),
        port: config.get<number>('DB_PORT', 5432),
        username: config.get<string>('DB_USER', 'postgres'),
        password: config.get<string>('DB_PASSWORD', 'postgres'),
        database: config.get<string>('DB_NAME', 'hackathon_db'),
        // NB: prompt_vectors est géré hors TypeORM par VectorService (colonne pgvector
        // que `synchronize` ne sait pas typer et dropperait à chaque boot).
        entities: [User, UsageEvent, RawPrompt, ProcessingPolicy, ApiKey, Device, KeyIdentity, AiProvider, AiModel],
        synchronize: true,
        logging: config.get<string>('NODE_ENV') === 'development',
        // Robustesse boot Docker: postgres peut mettre quelques secondes à accepter
        // les connexions / résoudre le DNS après "healthy". On retente longtemps.
        retryAttempts: 20,
        retryDelay: 3000,
      }),
    }),
    AuthModule,
    UsersModule,
    AiModule,
    AnalyticsModule,
    ContentModule,
    AssistantModule,
    DashboardModule,
    CatalogModule,
    DevicesModule,
  ],
})
export class AppModule {}
