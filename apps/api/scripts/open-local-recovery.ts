// Local operator utility. Email arrives on stdin; reset links never appear in stdout or arguments.
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { OnboardingCrypto } from '../src/onboarding/onboarding-crypto';

async function main() {
  if (process.env.NODE_ENV === 'production' || process.env.PASSWORD_RESET_EMAIL_ENDPOINT) {
    throw new Error('Local inbox is available only with development capture delivery.');
  }
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const email = input.trim().toLowerCase();
  if (!email || email.length > 254 || !process.env.JWT_SECRET || !process.env.REDIS_URL) throw new Error('Local inbox configuration or email is missing.');
  const prisma = new PrismaClient();
  const redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1 });
  redis.on('error', () => undefined);
  try {
    const token = await prisma.passwordResetToken.findFirst({ where: {
      consumedAt: null, expiresAt: { gt: new Date() }, user: { email, isActive: true, activationStatus: 'ACTIVE' },
    }, orderBy: { createdAt: 'desc' } });
    const sealed = token && await redis.get('recovery:local-inbox:' + token.id);
    if (!token || !sealed) throw new Error('No captured recovery message. Request recovery and wait a few seconds.');
    const crypto = new OnboardingCrypto(createHash('sha256').update('fraudsentinel/recovery/v1\0' + process.env.JWT_SECRET).digest('hex'));
    const payload = JSON.parse(crypto.open(token.id, sealed));
    const url = new URL(payload.url);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/reset-password') {
      throw new Error('Only local recovery links can be opened by this utility.');
    }
    await new Promise<void>((resolve, reject) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$link = [Console]::In.ReadToEnd(); Start-Process -FilePath $link'], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
      child.on('error', reject);
      child.on('exit', (code) => code === 0 ? resolve() : reject(new Error('Browser launch failed.')));
      child.stdin.end(url.href);
    });
    console.log('Opened captured recovery message in your browser.');
  } finally { await prisma.$disconnect(); await redis.quit(); }
}
main().catch(() => { console.error('Unable to open local recovery message. Check the account, local delivery mode and service configuration.'); process.exitCode = 1; });
