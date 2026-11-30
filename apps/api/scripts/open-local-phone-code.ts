// Browser opening is the default. Printing requires an explicit development-only flag.
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { OnboardingCrypto } from '../src/onboarding/onboarding-crypto';

async function main() {
  const printCode = process.argv.includes('--print-code');
  if (printCode && process.env.NODE_ENV !== 'development') throw new Error('Printing requires explicit development mode.');
  if (process.env.NODE_ENV === 'production' || process.env.PHONE_LOGIN_SMS_ENABLED === 'true') throw new Error('Local capture is disabled.');
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const email = input.trim().toLowerCase();
  const prisma = new PrismaClient();
  const redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 1 });
  redis.on('error', () => undefined);
  try {
    const user = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' }, isActive: true, activationStatus: 'ACTIVE',
      OR: [{ orgId: null }, { org: { isActive: true } }] }, select: { id: true, authVersion: true } });
    const capture = user && await redis.get('phone-login:local-inbox:' + user.id);
    if (!user || !capture || !process.env.JWT_SECRET) throw new Error('No active capture.');
    const crypto = new OnboardingCrypto(createHash('sha256').update('fraudsentinel/phone-login/v1\0' + process.env.JWT_SECRET).digest('hex'));
    const sms = JSON.parse(crypto.open(user.id, capture));
    const pending = await redis.get('phone-login:challenge:' + user.id);
    if (!pending) throw new Error('No unexpired pending challenge.');
    const challenge = JSON.parse(pending);
    if (challenge.attempts >= 5 || challenge.version !== user.authVersion || challenge.phone !== sms.phone ||
      !crypto.matches(challenge.digest, `${user.id}:${sms.phone}:${user.authVersion}`, sms.code)) throw new Error('Capture is stale.');
    if (printCode) {
      // Explicit operator invocation only; never enabled by an HTTP route or production mode.
      console.log('Development-only verification code: ' + sms.code);
      return;
    }
    const url = new URL('/verify-phone', process.env.PHONE_LOGIN_PUBLIC_URL || process.env.CORS_ORIGIN);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/^\d{6}$/.test(sms.code)) throw new Error('Invalid local capture.');
    url.hash = sms.code;
    await new Promise<void>((resolve, reject) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$link=[Console]::In.ReadToEnd(); Start-Process -FilePath $link'], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
      child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error('Browser launch failed.')));
      child.stdin.end(url.href);
    });
    console.log('Opened local phone verification in your browser.');
  } finally { await prisma.$disconnect(); await redis.quit(); }
}
main().catch(() => { console.error('Unable to open local phone verification. Confirm the signed-in account, development capture mode and pending request.'); process.exitCode = 1; });
