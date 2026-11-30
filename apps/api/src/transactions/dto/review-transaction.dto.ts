import {
  IsEnum,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { Decision, ReviewStatus } from '@prisma/client';

export class ReviewTransactionDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(ReviewStatus)
  reviewStatus?: ReviewStatus;

  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(Decision)
  decision?: Decision;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(1000)
  reviewedNote?: string;
}
