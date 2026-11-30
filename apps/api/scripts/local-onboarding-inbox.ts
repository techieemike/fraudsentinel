// Explicit development-only local email/SMS inspection. No HTTP endpoint exposes captures.
import 'reflect-metadata';
import { config } from 'dotenv';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { OnboardingCrypto } from '../src/onboarding/onboarding-crypto';
async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Local capture is disabled in production.');
  config({ path: join(process.env.LOCALAPPDATA!, 'FraudSentinel', 'security.env'), quiet: true });
  config({ path: '.env', quiet: true });
  if (process.env.NODE_ENV !== 'development' || !process.argv.includes('--show-local-message')) throw new Error('Requires NODE_ENV=development and explicit --show-local-message.');
  const database = new URL(process.env.DATABASE_URL!);
  const cache = new URL(process.env.REDIS_URL!);
  if (!['localhost','127.0.0.1'].includes(database.hostname) || database.port !== '5456' || database.pathname !== '/fraudsentinel' || !['localhost','127.0.0.1'].includes(cache.hostname)) throw new Error('Only the configured local development database and cache are supported.');
  const prompt = createInterface({ input: stdin, output: stdout });
  const email = (await prompt.question('Recipient email (local development only): ')).trim().toLowerCase(); prompt.close();
  if (!email.includes('@')) throw new Error('Provide a recipient email.');
  const prisma = new PrismaClient(); const redis = new Redis(process.env.REDIS_URL!);
  try {
    const messages = await prisma.onboardingMessage.findMany({ where: { expiresAt: { gt: new Date() }, invitation: { OR: [{ emailRestriction: email }, { registrations: { some: { user: { email: { equals: email, mode: 'insensitive' } } } } }] } }, orderBy: { createdAt: 'desc' }, take: 30 });
    const crypto = new OnboardingCrypto(process.env.ONBOARDING_KEY!);
    let found = 0;
    for (const message of messages) {
      const encrypted = await redis.get('onboarding:local-inbox:' + message.id); if (!encrypted) continue;
      const payload = JSON.parse(crypto.open(message.id, encrypted));
      if (message.purpose === 'CONTACT_VERIFICATION') {
        const current = await prisma.onboardingChallenge.findFirst({ where: { registrationId: payload.registrationId, channel: message.channel, consumedAt: null, expiresAt: { gt: new Date() }, registration: { user: { email: { equals: email, mode: 'insensitive' } } } } });
        if (!current || !crypto.matches(current.codeDigest, payload.registrationId + ':' + message.channel, payload.code)) continue;
      } else if (payload.to?.toLowerCase() !== email) continue;
      stdout.write('\n' + message.channel + ': ' + payload.subject + '\n' + payload.text + '\n');
      found++;
    }
    if (!found) stdout.write('No current matching local messages were found. Request delivery and try again.\n');
  } finally { await prisma.$disconnect(); await redis.quit(); }
}
main().catch(() => { console.error('Unable to inspect local delivery. Check explicit development mode, local configuration and recipient.'); process.exitCode = 1; });

