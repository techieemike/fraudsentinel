import {
  IsString,
  MinLength,
  MaxLength,
} from 'class-validator';

export class CreateEscalationDto {
  @IsString()
  transactionId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  reason!: string;
}