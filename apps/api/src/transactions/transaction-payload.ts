import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { IngestTransactionDto } from './transaction-event';
export function canonicalTransaction(input: IngestTransactionDto): IngestTransactionDto {
  const value = { ...input, amount: new Prisma.Decimal(input.amount).toFixed(2), timestamp: new Date(input.timestamp).toISOString(), synthetic: input.synthetic === true };
  return Object.fromEntries(Object.keys(value).sort().filter(key => value[key as keyof typeof value] !== undefined).map(key => [key, value[key as keyof typeof value]])) as unknown as IngestTransactionDto;
}
export function transactionPayloadHash(input: IngestTransactionDto): string {
  return createHash('sha256').update(JSON.stringify(canonicalTransaction(input))).digest('hex');
}
