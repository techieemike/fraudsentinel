import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  Matches,
} from 'class-validator';
import { RiskLevel } from '@prisma/client';

export class AnalyticsQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsIn(['auto', 'hour', 'day', 'week'])
  interval?: 'auto' | 'hour' | 'day' | 'week' = 'auto';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  channel?: string;

  @IsOptional()
  @IsIn(Object.values(RiskLevel))
  riskLevel?: RiskLevel;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  merchantId?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsOptional()
  @IsIn(['SYNTHETIC', 'NON_SYNTHETIC', 'UNMARKED'])
  provenance?: 'SYNTHETIC' | 'NON_SYNTHETIC' | 'UNMARKED';

  /**
   * Platform administrators may request a tenant aggregate explicitly.
   * Tenant users are always forced to their own organisation.
   */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  orgId?: string;
}
