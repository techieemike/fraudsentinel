// Test-only authenticator fixture helper. Never imported by application modules.
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { OnboardingCrypto } from '../src/onboarding/onboarding-crypto';
export async function fixtureMfaLogin(http: any, tx: Prisma.TransactionClient, credentials: { email?: string; identifier?: string; password: string }) {
  const identity = credentials.identifier ?? credentials.email!;
  const user = await tx.user.findFirstOrThrow({ where: { OR: [{ email: { equals: identity, mode: 'insensitive' } }, { phone: identity }] } });
  assert.match(user.email, /@example\.invalid$/);
  const crypto = new OnboardingCrypto(process.env.MFA_ENCRYPTION_KEY!);
  let credential = await tx.mfaCredential.findFirst({ where: { userId: user.id, revokedAt: null } });
  if (!credential) { const id = randomUUID(); credential = await tx.mfaCredential.create({ data: { id, userId: user.id, enabledAt: new Date(), encryptedSecret: crypto.seal(id, randomBytes(20).toString('base64')) } }); }
  // Independent fixture scenarios may sign in repeatedly within one TOTP period.
  await tx.mfaCredential.update({ where: { id: credential.id }, data: { lastCounter: null } });
  const login = await http.post('/api/v1/auth/login').send(credentials).expect(200); assert.equal(login.body.mfaRequired, true); assert.equal(login.body.accessToken, undefined);
  const secret = Buffer.from(crypto.open(credential.id, credential.encryptedSecret), 'base64'); const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
  const digest = createHmac('sha1',secret).update(counter).digest(); const code = String((digest.readUInt32BE(digest[19]&15)&0x7fffffff)%1000000).padStart(6,'0');
  return http.post('/api/v1/auth/mfa/verify').send({ challenge: login.body.challenge, code }).expect(200);
}
