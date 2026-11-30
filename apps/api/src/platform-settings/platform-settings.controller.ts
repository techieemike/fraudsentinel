import {
  Controller,
  Get,
  Param,
  Patch,
  Body,
  Req,
  UseGuards,
  Query,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles/roles.guard';
import { Roles } from '../auth/roles/roles.decorator';
import { UpdatePlatformSettingDto } from './dto/update-platform-setting.dto';
import { PlatformSettingsService } from './platform-settings.service';

interface AuthenticatedRequest extends Request {
  user: {
    id: string;
    email: string;
    name: string;
    role: Role;
    orgId: string | null;
  };
}

@Controller('platform-settings')
@UseGuards(JwtAuthGuard, RolesGuard)
export class PlatformSettingsController {
  constructor(
    private readonly platformSettingsService: PlatformSettingsService,
  ) {}

  @Get()
  findAll(@Req() request: AuthenticatedRequest) {
    return this.platformSettingsService.findAll(request.user);
  }

  @Get('resolve')
  async resolve(
    @Req() request: AuthenticatedRequest,
    @Query('key') key: string,
  ) {
    const setting = await this.platformSettingsService.resolveSetting(
      key,
      request.user.orgId,
    );
    return setting;
  }

  @Patch(':key')
  update(
    @Param('key') key: string,
    @Body() updateDto: UpdatePlatformSettingDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.platformSettingsService.update(
      key,
      updateDto.value,
      request.user,
      request.ip,
    );
  }
}