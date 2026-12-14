import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SandboxEnvironment, SandboxRun, SandboxSecret } from '../entities/sandbox.entity';
import { GatewayModule } from '../gateway/gateway.module';
import { SandboxController } from './sandbox.controller';
import { SandboxService } from './sandbox.service';

@Module({
  imports: [TypeOrmModule.forFeature([SandboxEnvironment, SandboxRun, SandboxSecret]), GatewayModule],
  controllers: [SandboxController],
  providers: [SandboxService],
})
export class SandboxModule {}
