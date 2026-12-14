import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerModule } from '@nestjs/throttler';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { CsrfGuard } from './auth/csrf.guard';
import { RolesGuard } from './auth/roles.guard';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { AiModule } from './ai/ai.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { ContentModule } from './content/content.module';
import { AssistantModule } from './assistant/assistant.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { CatalogModule } from './catalog/catalog.module';
import { DevicesModule } from './devices/devices.module';
import { OrgModule } from './org/org.module';
import { GatewayModule } from './gateway/gateway.module';
import { SandboxModule } from './sandbox/sandbox.module';
import { User } from './entities/user.entity';
import { Account } from './entities/account.entity';
import { Workspace } from './entities/workspace.entity';
import { Member } from './entities/member.entity';
import { IngestionKey } from './entities/ingestion-key.entity';
import { UsageEvent } from './entities/usage-event.entity';
import { RawPrompt } from './entities/raw-prompt.entity';
import { ProcessingPolicy } from './entities/processing-policy.entity';
import { ApiKey } from './entities/api-key.entity';
import { Device } from './entities/device.entity';
import { KeyIdentity } from './devices/key-identity.entity';
import { AiProvider } from './entities/ai-provider.entity';
import { AiModel } from './entities/ai-model.entity';
import { ModelPricing } from './entities/model-pricing.entity';
import { Invitation } from './entities/invitation.entity';
import { RawPromptAccess } from './entities/raw-prompt-access.entity';
import { OrganizationProviderPolicy } from './entities/organization-provider-policy.entity';
import { OrganizationModelPolicy } from './entities/organization-model-policy.entity';
import { GatewayAccessKey, GatewayEvent, GatewayRoute } from './entities/gateway.entity';
import { SandboxEnvironment, SandboxRun, SandboxSecret } from './entities/sandbox.entity';
import { InitialSchema1759999999000 } from './migrations/1759999999000-initial-schema';
import { Hardening1760000000000 } from './migrations/1760000000000-hardening';
import { OrganizationCatalogPolicy1760000001000 } from './migrations/1760000001000-organization-catalog-policy';
import { UsageEventWorkspace1760000002000 } from './migrations/1760000002000-usage-event-workspace';
import { Gateway1760000003000 } from './migrations/1760000003000-gateway';
import { Sandboxes1760000004000 } from './migrations/1760000004000-sandboxes';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env' }),
    // Rate limiting. Applied only where ThrottlerGuard is used (auth routes) so
    // the high-volume proxy ingestion endpoints are never throttled.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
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
        entities: [
          User,
          Account,
          Workspace,
          Member,
          Invitation,
          IngestionKey,
          UsageEvent,
          RawPrompt,
          RawPromptAccess,
          ProcessingPolicy,
          ApiKey,
          Device,
          KeyIdentity,
          AiProvider,
          AiModel,
          ModelPricing,
          OrganizationProviderPolicy,
          OrganizationModelPolicy,
          GatewayRoute,
          GatewayAccessKey,
          GatewayEvent,
          SandboxEnvironment,
          SandboxSecret,
          SandboxRun,
        ],
        migrations: [
          InitialSchema1759999999000,
          Hardening1760000000000,
          OrganizationCatalogPolicy1760000001000,
          UsageEventWorkspace1760000002000,
          Gateway1760000003000,
          Sandboxes1760000004000,
        ],
        // Production schema changes are applied through reviewed migrations, never at boot.
        synchronize: config.get<string>('NODE_ENV') !== 'production',
        migrationsRun: config.get<string>('NODE_ENV') === 'production',
        // Log seulement erreurs/migrations (pas chaque SELECT/UPDATE — noyait le boot
        // de centaines de lignes `query:` et ralentissait le démarrage).
        logging: ['error', 'warn', 'schema'],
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
    OrgModule,
    GatewayModule,
    SandboxModule,
  ],
  // Global default-deny: every route is authenticated (JwtAuthGuard) unless
  // @Public(), then role-checked (RolesGuard) where @Roles(...) is present.
  // Order matters: auth runs before the role check.
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
