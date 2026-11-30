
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
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { Permissions } from '../auth/permissions/permissions.decorator';
import { RolesGuard } from '../auth/roles/roles.guard';
import { Roles } from '../auth/roles/roles.decorator';
import { CreateUserDto } from './dto/create-user.dto';
import { ProvisionTenantAdminDto } from './dto/provision-tenant-admin.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UsersService } from './users.service';

interface AuthenticatedRequest extends Request {
  user: {
    id: string;
    email: string;
    name: string;
    role: Role;
    orgId: string | null;
  };
}

@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @UseGuards(PermissionsGuard)
  @Permissions('users.read')
  findAll(@Req() request: AuthenticatedRequest) {
    return this.usersService.findAll(request.user);
  }

  @Get(':id')
  @UseGuards(PermissionsGuard)
  @Permissions('users.read')
  findOne(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.usersService.findOne(id, request.user);
  }

  @Post()
  @UseGuards(PermissionsGuard)
  @Permissions('users.manage')
  create(
    @Body() createUserDto: CreateUserDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.usersService.create(
      createUserDto,
      request.user,
      request.ip,
    );
  }

  @Patch(':id')
  @UseGuards(PermissionsGuard)
  @Permissions('users.manage')
  update(
    @Param('id') id: string,
    @Body() updateUserDto: UpdateUserDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.usersService.update(
      id,
      updateUserDto,
      request.user,
      request.ip,
    );
  }

  @Patch(':id/activate')
  @UseGuards(PermissionsGuard)
  @Permissions('users.manage')
  activate(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.usersService.activate(
      id,
      request.user,
      request.ip,
    );
  }

  @Patch(':id/deactivate')
  @UseGuards(PermissionsGuard)
  @Permissions('users.manage')
  deactivate(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.usersService.deactivate(
      id,
      request.user,
      request.ip,
    );
  }

  @Post('provision-admin/:orgId')
  @UseGuards(RolesGuard)
  @Roles(Role.SUPER_ADMIN)
  provisionTenantAdmin(
    @Param('orgId') orgId: string,
    @Body() createUserDto: ProvisionTenantAdminDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.usersService.provisionTenantAdmin(
      orgId,
      createUserDto,
      request.user,
      request.ip,
    );
  }
}
