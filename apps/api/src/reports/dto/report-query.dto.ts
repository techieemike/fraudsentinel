import { Transform } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

export class ReportQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.toUpperCase() : value)
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsOptional()
  @IsIn(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
  riskLevel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  channel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  merchantId?: string;

  /** Platform administrators may narrow aggregate reports to one tenant. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  orgId?: string;

  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? Number(value) : value)
  @IsInt()
  @Min(1)
  @Max(10000)
  limit = 1000;
}
