import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { OnboardingCrypto } from '../onboarding/onboarding-crypto';

@Injectable()
export class RecoveryEmailWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setTimeout>;
  private run?: Promise<void>;
  private stopping = false;
  private cursor = '0';
  private readonly logger = new Logger(RecoveryEmailWorker.name);
  constructor(private readonly prisma: PrismaService, private readonly redis: RedisService,
    private readonly config: ConfigService) {}

  onModuleInit() { this.schedule(); }
  async onModuleDestroy() { this.stopping = true; clearTimeout(this.timer); await this.run; }
  private schedule() {
    this.timer = setTimeout(() => {
      this.run = this.poll().catch(() => { this.logger.warn('Recovery email processing unavailable.'); })
        .finally(() => { if (!this.stopping) this.schedule(); });
    }, 2000);
  }
  async poll() {
    const redis = this.redis.getClient();
    const owner = randomUUID();
    const lock = await redis.set('recovery:worker-lock', owner, 'PX', 30000, 'NX');
    if (!lock) return;
    // The bounded scan and HTTP timeout finish before the lease. A crashed worker retries after expiry.
    try {
      const [cursor, keys] = await redis.scan(this.cursor, 'MATCH', 'recovery:mail:*', 'COUNT', 100);
      this.cursor = cursor;
      for (const key of keys.slice(0, 3)) {
        const id = key.slice('recovery:mail:'.length);
        const sealed = await redis.get(key);
        if (!sealed) continue;
        const token = await this.prisma.passwordResetToken.findFirst({
          where: { id, consumedAt: null, expiresAt: { gt: new Date() } },
          include: { user: { select: { email: true, isActive: true, activationStatus: true } } },
        });
        if (!token || !token.user.isActive || token.user.activationStatus !== 'ACTIVE') { await redis.del(key); continue; }
        const crypto = new OnboardingCrypto(createHash('sha256').update('fraudsentinel/recovery/v1\0' +
          this.config.getOrThrow<string>('JWT_SECRET')).digest('hex'));
        const payload = JSON.parse(crypto.open(id, sealed));
        if (payload.to !== token.user.email) { await redis.del(key); continue; }
        const endpoint = this.config.get<string>('PASSWORD_RESET_EMAIL_ENDPOINT');
        if (!endpoint) {
          if (this.config.get('NODE_ENV') === 'production') continue;
          await redis.set('recovery:local-inbox:' + id, sealed, 'EX', Math.max(1, Math.floor((token.expiresAt.getTime() - Date.now()) / 1000)));
        } else {
          const url = new URL(endpoint);
          const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
          if (url.username || url.password || url.search || url.hash ||
              !(url.protocol === 'https:' || local && url.protocol === 'http:' && this.config.get('NODE_ENV') !== 'production')) {
            throw new Error('Invalid recovery gateway');
          }
          const secret = this.config.get<string>('PASSWORD_RESET_EMAIL_TOKEN');
          const from = this.config.get<string>('PASSWORD_RESET_EMAIL_FROM');
          if (!from || !local && !secret) throw new Error('Recovery email gateway is not configured');
          const response = await fetch(url, {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': id,
              ...(secret ? { Authorization: 'Bearer ' + secret } : {}) },
            body: JSON.stringify({
              from, to: payload.to, subject: 'FraudSentinel — Reset your password',
              text: 'Reset your FraudSentinel password: ' + payload.url + '\nThis link expires in 15 minutes.',
            }),
          });
          await response.body?.cancel().catch(() => undefined);
          if (!response.ok) continue;
        }
        await redis.del(key);
      }
    } finally {
      await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end; return 0",
        1, 'recovery:worker-lock', owner);
    }
  }
}
