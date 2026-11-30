import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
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
import { QueryTransactionsDto } from './dto/query-transactions.dto';
import { AnalyticsQueryDto } from './dto/analytics-query.dto';
import { ReviewTransactionDto } from './dto/review-transaction.dto';
import { ReopenTransactionDto } from './dto/reopen-transaction.dto';
import { TransactionsService } from './transactions.service';
import { IngestTransactionDto } from './transaction-event';
import { TransactionIngestionService } from './transaction-ingestion.service';
import { PrismaService } from '../prisma/prisma.service';
import { RiskThresholdsDto, RiskThresholdsService } from './risk-thresholds.service';
import { StreamOperationsService } from './stream-operations.service';
import { LiveQuery, LiveTransactionsService } from './live-transactions.service';
import { TransactionAnalyticsService } from './transaction-analytics.service';

interface AuthenticatedRequest extends Request {
  user: {
    id: string;
    email: string;
    name: string;
    role: Role;
    orgId: string | null;
  };
}

@Controller('transactions')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class TransactionsController {
  constructor(
    private readonly transactionsService: TransactionsService,
    private readonly ingestion: TransactionIngestionService,
    private readonly prisma: PrismaService,
    private readonly thresholds: RiskThresholdsService,
    private readonly operations: StreamOperationsService,
    private readonly live: LiveTransactionsService,
    private readonly analytics: TransactionAnalyticsService,
  ) {}

  @Get()
  @Permissions('transactions.read')
  findAll(
    @Query() query: QueryTransactionsDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.transactionsService.findAll(query, request.user);
  }

  @Get('priority-alerts')
  @Permissions('alerts.read')
  listPriorityAlerts(@Req() request: AuthenticatedRequest) {
    const { orgId, role } = request.user;
    if (!orgId || (role !== Role.ADMIN && role !== Role.ANALYST)) {
      throw new ForbiddenException('Only tenant administrators and analysts can view priority alerts.');
    }
    return this.prisma.alertOutbox.findMany({
      where: { orgId, eventType: 'fraud.high-risk.v1' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
      select: { id: true, aggregateId: true, payload: true, createdAt: true },
    });
  }

  @Get('live')
  liveTransactions(@Query() query:LiveQuery,@Req() request:AuthenticatedRequest){return this.live.snapshot(query,request.user);}

  @Get('analytics')
  @Permissions('dashboard.read')
  transactionAnalytics(
    @Query() query: AnalyticsQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.analytics.overview(query, request.user);
  }

  @Get(':id/explanation')
  @Permissions('dashboard.read')
  explanation(@Param('id') id:string,@Req() request:AuthenticatedRequest){return this.live.explanation(id,request.user);}

  @Get('processing/:eventId')
  @Permissions('transactions.read')
  processing(@Param('eventId') eventId: string, @Req() req: AuthenticatedRequest) {
    return this.ingestion.status(eventId, req.user);
  }

  @Post('processing/:eventId/retry')
  @HttpCode(202)
  @Permissions('transactions.ingest')
  retryProcessing(@Param('eventId') eventId: string, @Req() req: AuthenticatedRequest) {
    return this.ingestion.retry(eventId, req.user);
  }

  @Get('stream-operations')
  @Permissions('dashboard.read')
  getOperations(@Req() request: AuthenticatedRequest) {
    if (request.user.role !== Role.SUPER_ADMIN || request.user.orgId !== null) {
      throw new ForbiddenException('Only platform administrators can view streaming operations.');
    }
    return this.operations.snapshot();
  }

  @Post()
  @HttpCode(202)
  @Permissions('transactions.ingest')
  ingest(@Body() dto: IngestTransactionDto, @Req() request: AuthenticatedRequest) {
    return this.ingestion.ingest(dto, request.user);
  }

  @Get('risk-thresholds')
  @Permissions('settings.read')
  getThresholds(@Req() request: AuthenticatedRequest) {
    const { orgId, role } = request.user;
    if (!orgId || role !== Role.ADMIN) {
      throw new ForbiddenException('Only tenant administrators can view fraud risk thresholds.');
    }
    return this.thresholds.get(orgId);
  }

  @Patch('risk-thresholds')
  @Permissions('settings.manage')
  updateThresholds(@Body() dto: RiskThresholdsDto, @Req() request: AuthenticatedRequest) {
    return this.thresholds.update(dto, request.user);
  }

  @Get('stats')
  @Permissions('transactions.read')
  getStats(@Req() request: AuthenticatedRequest) {
    return this.transactionsService.getStats(request.user);
  }
  @Get(':id')
  @Permissions('transactions.read')
  findOne(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.transactionsService.findOne(id, request.user);
  }

  @Patch(':id/reopen')
  @Permissions('transactions.review')
  reopen(
    @Param('id') id: string,
    @Body() dto: ReopenTransactionDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.transactionsService.reopenTransaction(
      id,
      dto?.reason,
      request.user,
    );
  }

  @Patch(':id/acquire')
  @Permissions('transactions.review')
  acquire(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.transactionsService.acquireTransaction(
      id,
      request.user,
    );
  }

  @Patch(':id/release')
  @Permissions('transactions.review')
  release(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.transactionsService.releaseTransaction(
      id,
      request.user,
    );
  }

  @Patch(':id/review')
  @Permissions('transactions.review')
  review(
    @Param('id') id: string,
    @Body() reviewDto: ReviewTransactionDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.transactionsService.reviewTransaction(
      id,
      reviewDto,
      request.user,
    );
  }
}
