import { AppModule } from './app.module';
import { AiModule } from './ai/ai.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { AssistantModule } from './assistant/assistant.module';
import { AuthModule } from './auth/auth.module';
import { CatalogModule } from './catalog/catalog.module';
import { ContentModule } from './content/content.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { DevicesModule } from './devices/devices.module';
import { OrgModule } from './org/org.module';
import { UsersModule } from './users/users.module';

describe('Nest module wiring', () => {
  it('loads the application and all feature module metadata', () => {
    const modules = [AppModule, AiModule, AnalyticsModule, AssistantModule, AuthModule, CatalogModule, ContentModule, DashboardModule, DevicesModule, OrgModule, UsersModule];
    for (const module of modules) {
      expect(Reflect.getMetadata('imports', module) ?? Reflect.getMetadata('providers', module)).toBeDefined();
    }
  });
});
