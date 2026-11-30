import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { Permissions } from '../auth/permissions/permissions.decorator';
import { CreateInvestigationNoteDto } from './dto/create-investigation-note.dto';
import { InvestigationNotesService } from './investigation-notes.service';

interface AuthenticatedRequest extends Request {
  user: {
    id: string;
    email: string;
    name: string;
    role: Role;
    orgId: string | null;
  };
}

@Controller('investigation-notes')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class InvestigationNotesController {
  constructor(
    private readonly investigationNotesService: InvestigationNotesService,
  ) {}

  @Get('transaction/:transactionId')
  @Permissions('transactions.read')
  findAllByTransaction(
    @Param('transactionId') transactionId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.investigationNotesService.findAllByTransaction(
      transactionId,
      request.user,
    );
  }

  @Post()
  @Permissions('transactions.review')
  create(
    @Body() createDto: CreateInvestigationNoteDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.investigationNotesService.create(createDto, request.user);
  }
}
