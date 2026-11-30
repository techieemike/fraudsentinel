import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { Permissions } from '../auth/permissions/permissions.decorator';
import { CreateEscalationDto } from './dto/create-escalation.dto';
import { EscalationDecisionDto } from './dto/escalation-decision.dto';
import { QueryEscalationsDto } from './dto/query-escalations.dto';
import { EscalationsService } from './escalations.service';

interface AuthenticatedRequest extends Request {
  user: {
    id: string;
    email: string;
    name: string;
    role: Role;
    orgId: string | null;
  };
}

@Controller('escalations')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class EscalationsController {
  constructor(
    private readonly escalationsService: EscalationsService,
  ) {}

  @Get()
  @Permissions('escalations.read')
  findAll(
    @Query() query: QueryEscalationsDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.escalationsService.findAll(query, request.user);
  }

  @Get(':id')
  @Permissions('escalations.read')
  findOne(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.escalationsService.findOne(id, request.user);
  }

  @Post()
  @Permissions('escalations.manage')
  create(
    @Body() createDto: CreateEscalationDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.escalationsService.create(createDto, request.user);
  }

  @Patch(':id/decision')
  @Permissions('escalations.resolve')
  decide(
    @Param('id') id: string,
    @Body() decisionDto: EscalationDecisionDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.escalationsService.decide(
      id,
      decisionDto,
      request.user,
    );
  }
}