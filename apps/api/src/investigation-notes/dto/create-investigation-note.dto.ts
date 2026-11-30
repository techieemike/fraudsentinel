import {
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateInvestigationNoteDto {
  @IsString()
  transactionId!: string;

  @IsOptional()
  @IsString()
  escalationId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  note!: string;
}
