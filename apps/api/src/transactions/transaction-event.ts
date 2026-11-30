import { Transform } from 'class-transformer';
import { IsBoolean, IsISO8601, IsString, IsUUID, Length, Matches, ValidateIf } from 'class-validator';
import { canonicalPaymentChannel } from './payment-channel';

export const TRANSACTION_TOPIC = 'fraudsentinel.transactions.v1';

export class IngestTransactionDto {
  @IsUUID()
  eventId!: string;

  @IsString()
  @Length(1, 128)
  merchantId!: string;

  @IsString()
  @Length(1, 128)
  transactionRef!: string;

  @Matches(/^(?!0(?:\.0{1,2})?$)(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/)
  amount!: string;

  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  timestamp!: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  synthetic?: boolean;

  @Transform(({ value }) =>
    typeof value === 'string' ? canonicalPaymentChannel(value) : value,
  )
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Length(1, 64)
  paymentChannel?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  country?: string;

  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[A-Za-z0-9_-]{1,128}$/)
  accountId?: string;

  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[A-Za-z0-9_-]{1,128}$/)
  deviceId?: string;

  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[A-Za-z0-9_-]{1,128}$/)
  networkId?: string;
}

export interface TransactionEvent {
  type: 'transaction.received';
  version: 1;
  orgId: string;
  actorId: string;
  transaction: IngestTransactionDto;
}
