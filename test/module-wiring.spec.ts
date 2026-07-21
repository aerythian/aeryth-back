import { AppModule } from '../src/app.module';
import { AiModule } from '../src/ai/ai.module';
import { AnalyticsModule } from '../src/analytics/analytics.module';
import { AssistantModule } from '../src/assistant/assistant.module';
import { AuthModule } from '../src/auth/auth.module';
import { CatalogModule } from '../src/catalog/catalog.module';
import { ContentModule } from '../src/content/content.module';
import { DashboardModule } from '../src/dashboard/dashboard.module';
import { DevicesModule } from '../src/devices/devices.module';
import { OrgModule } from '../src/org/org.module';
import { UsersModule } from '../src/users/users.module';
import { TelemetryModule } from '../src/telemetry/telemetry.module';

describe('Nest module wiring', () => {
  it('loads the application and all feature module metadata', () => {
    const modules = [AppModule, AiModule, AnalyticsModule, AssistantModule, AuthModule, CatalogModule, ContentModule, DashboardModule, DevicesModule, OrgModule, TelemetryModule, UsersModule];
    for (const module of modules) {
      expect(Reflect.getMetadata('imports', module) ?? Reflect.getMetadata('providers', module)).toBeDefined();
    }
  });
});
