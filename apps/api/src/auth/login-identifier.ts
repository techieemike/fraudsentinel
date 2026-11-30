import { isEmail } from 'class-validator';

// Require an explicit country code. Never guess a country or strip arbitrary punctuation.
export function normalizePhone(value: string): string | null {
  const phone = value.trim();
  return /^\+[1-9]\d{1,14}$/.test(phone) ? phone : null;
}

// Derive display status only from the same persisted ownership binding used by login.
export function phoneLoginEnabled(user: {
  phone?: string | null; phoneVerifiedNumber?: string | null; phoneVerifiedAt?: Date | null;
}): boolean {
  return typeof user.phone === 'string' && normalizePhone(user.phone) === user.phone &&
    user.phoneVerifiedNumber === user.phone && user.phoneVerifiedAt != null;
}

export function normalizeIdentifier(value: unknown): { email: string } | { phone: string } | null {
  if (typeof value !== 'string' || value.length > 254) return null;
  const normalized = value.trim();
  const phone = normalizePhone(normalized);
  if (phone) return { phone };
  const email = normalized.toLowerCase();
  return isEmail(email) ? { email } : null;
}
