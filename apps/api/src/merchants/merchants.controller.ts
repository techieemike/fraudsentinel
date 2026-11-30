import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { IsNotEmpty, IsString } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { Permissions } from '../auth/permissions/permissions.decorator';
import { MerchantsService } from './merchants.service';

interface AuthenticatedRequest extends Request {
  user: {
    id: string;
    email: string;
    name: string;
    role: Role;
    orgId: string | null;
  };
}

class AssignMerchantOwnerDto {
  @IsString()
  @IsNotEmpty()
  userId!: string;
}

@Controller('merchants')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class MerchantsController {
  constructor(
    private readonly merchantsService: MerchantsService,
  ) {}

  @Get()
  @Permissions('merchants.read')
  findAll(@Req() request: AuthenticatedRequest) {
    return this.merchantsService.findAll(request.user);
  }

  @Get(':id')
  @Permissions('merchants.read')
  findOne(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.merchantsService.findOne(id, request.user);
  }

  @Get(':id/owners')
  @Permissions('merchants.manage')
  listOwners(
    @Param('id') merchantId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.merchantsService.listOwners(
      merchantId,
      request.user,
    );
  }

  @Post(':id/owners')
  @Permissions('merchants.manage')
  assignOwner(
    @Param('id') merchantId: string,
    @Body() dto: AssignMerchantOwnerDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.merchantsService.assignOwner(
      merchantId,
      dto.userId,
      request.user,
    );
  }

  @Delete(':id/owners/:userId')
  @Permissions('merchants.manage')
  removeOwner(
    @Param('id') merchantId: string,
    @Param('userId') userId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.merchantsService.removeOwner(
      merchantId,
      userId,
      request.user,
    );
  }
}
