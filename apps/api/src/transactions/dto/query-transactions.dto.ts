import { Transform } from 'class-transformer';
import {
  IsIn,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { RiskLevel, ReviewStatus, Decision } from '@prisma/client';

export class QueryTransactionsDto {
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 25;

  @IsOptional()
  @IsIn([
    'MY_INVESTIGATIONS',
    'ACQUIRED',
    'UNASSIGNED',
    'INVESTIGATION_HISTORY',
    'ALL_ACTIVE',
    'CLOSED_INVESTIGATIONS',
  ])
  investigationView?:
    | 'MY_INVESTIGATIONS'
    | 'ACQUIRED'
    | 'UNASSIGNED'
    | 'INVESTIGATION_HISTORY'
    | 'ALL_ACTIVE'
    | 'CLOSED_INVESTIGATIONS';

  @IsOptional()
  @IsEnum(RiskLevel)
  riskLevel?: RiskLevel;

  @IsOptional()
  @IsEnum(ReviewStatus)
  reviewStatus?: ReviewStatus;

  @IsOptional()
  @IsEnum(Decision)
  decision?: Decision;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  merchantId?: string;
  @IsOptional()
  @IsIn([
    'PENDING_REVIEWS',
    'INVESTIGATED',
    'NOT_YET_ESCALATED',
    'PENDING_ESCALATIONS',
  ])
  dashboardView?:
    | 'PENDING_REVIEWS'
    | 'INVESTIGATED'
    | 'NOT_YET_ESCALATED'
    | 'PENDING_ESCALATIONS';
}
