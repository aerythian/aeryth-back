import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Account } from '../entities/account.entity';
import { Workspace } from '../entities/workspace.entity';
import { Member } from '../entities/member.entity';
import { IngestionKey } from '../entities/ingestion-key.entity';
import { Invitation } from '../entities/invitation.entity';
import { UsersModule } from '../users/users.module';
import { DevicesModule } from '../devices/devices.module';
import { AiModule } from '../ai/ai.module';
import { OrgService } from './org.service';
import { OrgController } from './org.controller';
import { BindController } from './bind.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Account, Workspace, Member, Invitation, IngestionKey]),
    UsersModule,
    DevicesModule,
    AiModule,
  ],
  providers: [OrgService],
  controllers: [OrgController, BindController],
})
export class OrgModule {}
