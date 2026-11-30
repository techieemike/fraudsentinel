
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles/roles.guard';
import { Roles } from '../auth/roles/roles.decorator';
import { CreateTenantDto } from './dto/create-tenant.dto';
import { UpdateTenantDto } from './dto/update-tenant.dto';
import { TenantsService } from './tenants.service';

interface AuthenticatedRequest extends Request {
  user: {
    id: string;
    email: string;
    name: string;
    role: Role;
    orgId: string | null;
  };
}

@Controller('tenants')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN)
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  @Post()
  create(
    @Body() createTenantDto: CreateTenantDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.tenantsService.create(
      createTenantDto,
      request.user,
      request.ip,
    );
  }

  @Get()
  findAll(@Req() request: AuthenticatedRequest) {
    return this.tenantsService.findAll(request.user);
  }

  @Get(':id')
  findOne(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.tenantsService.findOne(id, request.user);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() updateTenantDto: UpdateTenantDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.tenantsService.update(
      id,
      updateTenantDto,
      request.user,
      request.ip,
    );
  }

  @Patch(':id/suspend')
  suspend(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.tenantsService.suspend(
      id,
      request.user,
      request.ip,
    );
  }

  @Patch(':id/reactivate')
  reactivate(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.tenantsService.reactivate(
      id,
      request.user,
      request.ip,
    );
  }
}
