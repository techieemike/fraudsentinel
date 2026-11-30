import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import type { Request, Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { Permissions } from '../auth/permissions/permissions.decorator';
import { ReportQueryDto } from './dto/report-query.dto';
import { ReportsService } from './reports.service';

interface AuthenticatedRequest extends Request {
  user: { id: string; role: Role; orgId: string | null };
}

@Controller('reports')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('summary')
  @Permissions('dashboard.read')
  summary(@Query() query: ReportQueryDto, @Req() request: AuthenticatedRequest) {
    return this.reports.summary(query, request.user);
  }

  @Get('export')
  @Permissions('transactions.export')
  async export(@Query() query: ReportQueryDto, @Req() request: AuthenticatedRequest, @Res() response: Response) {
    const result = await this.reports.exportCsv(query, request.user);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    response.send(result.csv);
  }
}
