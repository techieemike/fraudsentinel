import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ModelsController } from './models.controller';
import { ModelTelemetryService } from './model-telemetry.service';

@Module({
  imports: [AuthModule],
  controllers: [ModelsController],
  providers: [ModelTelemetryService],
  exports: [ModelTelemetryService],
})
export class ModelsModule {}
