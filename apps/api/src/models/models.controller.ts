import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { Permissions } from '../auth/permissions/permissions.decorator';
import { ModelTelemetryQueryDto } from './dto/model-telemetry-query.dto';
import { ModelTelemetryService } from './model-telemetry.service';

interface AuthenticatedRequest extends Request {
  user: { id: string; role: Role; orgId: string | null };
}

@Controller('models')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ModelsController {
  constructor(private readonly telemetry: ModelTelemetryService) {}

  @Get('telemetry')
  @Permissions('models.read')
  getTelemetry(
    @Query() query: ModelTelemetryQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<unknown> {
    return this.telemetry.overview(query, request.user);
  }
}
