import {
  createCipheriv, createDecipheriv, createHash, createHmac,
  randomBytes, randomInt, timingSafeEqual,
} from 'node:crypto';

export function newOnboardingToken(): string {
  return randomBytes(32).toString('base64url');
}

export function tokenDigest(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export class OnboardingCrypto {
  private readonly encryptionKey: Buffer;
  private readonly digestKey: Buffer;

  constructor(key: string) {
    if (!/^[a-f\d]{64}$/i.test(key)) {
      throw new Error('ONBOARDING_KEY must be a 32-byte hexadecimal key.');
    }
    const master = Buffer.from(key, 'hex');
    this.encryptionKey = createHmac('sha256', master).update('fraudsentinel/onboarding/encryption/v1').digest();
    this.digestKey = createHmac('sha256', master).update('fraudsentinel/onboarding/digest/v1').digest();
  }

  newCode(): string {
    return randomInt(1_000_000).toString().padStart(6, '0');
  }

  digest(context: string, code: string): string {
    return createHmac('sha256', this.digestKey).update(JSON.stringify([context, code])).digest('hex');
  }

  matches(expected: string, context: string, code: string): boolean {
    const actual = Buffer.from(this.digest(context, code), 'hex');
    const reference = Buffer.from(expected, 'hex');
    return reference.length === actual.length && timingSafeEqual(reference, actual);
  }

  seal(context: string, value: string): string {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, nonce);
    cipher.setAAD(Buffer.from(context));
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString('base64url');
  }

  open(context: string, sealed: string): string {
    const payload = Buffer.from(sealed, 'base64url');
    if (payload.length < 28) throw new Error('Invalid encrypted onboarding data.');
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, payload.subarray(0, 12));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(payload.subarray(12, 28));
    return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString('utf8');
  }
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function authenticatorKey(secret: Buffer): string {
  let encoded = '';
  let bits = 0;
  let accumulator = 0;
  for (const value of secret) {
    accumulator = (accumulator << 8) | value;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      encoded += BASE32[(accumulator >>> bits) & 31];
    }
  }
  if (bits) encoded += BASE32[(accumulator << (5 - bits)) & 31];
  return encoded;
}

export function totpCounter(secret: Buffer, code: string, now: number, lastCounter: bigint | null): bigint | null {
  if (!/^\d{6}$/.test(code)) return null;
  const counter = BigInt(Math.floor(now / 30_000));
  const submitted = Buffer.from(code);
  for (const step of [counter, counter - 1n, counter + 1n]) {
    if (step < 0n || (lastCounter !== null && step <= lastCounter)) continue;
    const message = Buffer.alloc(8);
    message.writeBigUInt64BE(step);
    const hash = createHmac('sha1', secret).update(message).digest();
    const offset = hash.at(-1)! & 15;
    const expected = ((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
    if (timingSafeEqual(submitted, Buffer.from(expected))) return step;
  }
  return null;
}
