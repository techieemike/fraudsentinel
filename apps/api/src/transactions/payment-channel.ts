import { Prisma } from '@prisma/client';

/**
 * Africa-first payment channels accepted by the ingestion API. Aliases are
 * normalised once at acceptance, so analytics, exports and worker persistence
 * all agree on the same labels.
 */
export const CORE_PAYMENT_CHANNELS = [
  'Mobile Money',
  'Card',
  'Bank Transfer',
  'USSD',
] as const;

export const PAYMENT_CHANNEL_ALIASES: Record<string, string> = {
  mobilemoney: 'Mobile Money',
  momo: 'Mobile Money',
  card: 'Card',
  debitcard: 'Card',
  creditcard: 'Card',
  banktransfer: 'Bank Transfer',
  wire: 'Bank Transfer',
  wiretransfer: 'Bank Transfer',
  ussd: 'USSD',
  crypto: 'Crypto',
  cryptocurrency: 'Crypto',
  ewallet: 'Digital Wallet',
  wallet: 'Digital Wallet',
};

const normaliseKey = (value: string) =>
  value.trim().toLowerCase().replace(/[\s_-]+/g, '');

/** Returns a stable display label, or undefined when the input is empty. */
export function canonicalPaymentChannel(raw?: string | null): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const key = normaliseKey(raw);
  return PAYMENT_CHANNEL_ALIASES[key] ?? raw.trim();
}

/** Unknown and unclassified records share one explicit analytics bucket. */
export function displayPaymentChannel(raw?: string | null): string {
  const label = canonicalPaymentChannel(raw);
  if (!label || normaliseKey(label) === 'unknown') {
    return 'Unknown / unclassified';
  }
  return label;
}

/**
 * SQL comparison values. Canonical labels and every legacy alias map to the
 * same set so historical `wire`/`momo` rows remain filterable.
 */
export function paymentChannelFilterValues(raw: string): string[] {
  const target = normaliseKey(canonicalPaymentChannel(raw) ?? raw);
  const values = new Set<string>([target]);
  for (const [alias, label] of Object.entries(PAYMENT_CHANNEL_ALIASES)) {
    if (normaliseKey(label) === target) values.add(alias);
  }
  return [...values];
}

/** Column expression used by raw SQL filters and groupings. */
export const PAYMENT_CHANNEL_SQL = Prisma.sql`regexp_replace(lower(coalesce(nullif(t."paymentChannel", ''), 'UNKNOWN')), '[\\s_-]+', '', 'g')`;
