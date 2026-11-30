import { fixtureMfaLogin } from './fixture-mfa';
// Explicit opt-in: all synthetic database writes are rolled back, including on failure.
import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaClient, Role } from '@prisma/client';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import * as argon2 from 'argon2';
import Redis from 'ioredis';
import { AuthModule } from '../src/auth/auth.module';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';
import { RecoveryEmailWorker } from '../src/auth/recovery-email.worker';
import { OnboardingCrypto } from '../src/onboarding/onboarding-crypto';

async function main() {
  assert.equal(process.env.RECOVERY_ROLLBACK_TEST, '1', 'Set RECOVERY_ROLLBACK_TEST=1 explicitly.');
  const prisma = new PrismaClient();
  const liveRedis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 1 });
  liveRedis.on('error', () => undefined);
  const namespace = 'recovery:test:' + randomUUID() + ':';
  const before = await Promise.all([prisma.user.count(), prisma.organization.count(), prisma.auditLog.count(), prisma.passwordResetToken.count()]);
  const rollback = new Error('ROLLBACK_TEST_ONLY');
  let verified = 0;
  try {
    await prisma.$transaction(async (tx) => {
      const organization = await tx.organization.findFirstOrThrow({ where: { isActive: true } });
      const redis = {
        eval: async (script: string, count: number, ...args: Array<string | number>) => liveRedis.eval(script, count,
          ...args.map((value, index) => index < count ? namespace + value : value)),
        set: async (key: string, value: string, ...args: Array<string | number>) => liveRedis.call('SET', namespace + key, value, ...args),
        get: async (key: string) => liveRedis.get(namespace + key),
        del: async (key: string) => liveRedis.del(namespace + key),
        scan: async (cursor: string) => {
          const [next, keys] = await liveRedis.scan(cursor, 'MATCH', namespace + 'recovery:mail:*', 'COUNT', 1000);
          return [next, keys.map((key) => key.slice(namespace.length))];
        },
      };
      const database = new Proxy(tx, { get(target, property) {
        if (property === '$transaction') return (fn: (client: typeof tx) => unknown) => fn(tx);
        return Reflect.get(target, property);
      } });
      const module = await Test.createTestingModule({ imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), PrismaModule, AuthModule] })
        .overrideProvider(PrismaService).useValue(database)
        .overrideProvider(RedisService).useValue({ getClient: () => redis })
        .overrideProvider(RecoveryEmailWorker).useValue({}).compile();
      const app = module.createNestApplication({ logger: false });
      app.setGlobalPrefix('api/v1');
      app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
      await app.init();
      const config = new ConfigService({ ...process.env, NODE_ENV: 'test', PASSWORD_RESET_EMAIL_ENDPOINT: '' });
      const worker = new RecoveryEmailWorker(database as unknown as PrismaService, { getClient: () => redis } as unknown as RedisService, config);
      const crypto = new OnboardingCrypto(createHash('sha256').update('fraudsentinel/recovery/v1\0' + process.env.JWT_SECRET).digest('hex'));
      const http = request(app.getHttpServer());
      try {
        for (const role of Object.values(Role)) {
          const email = `recovery-${randomUUID()}@example.invalid`;
          const password = randomUUID();
          const nextPassword = randomUUID();
          const user = await tx.user.create({ data: { email, password: await argon2.hash(password), name: 'Rollback recovery test', role, orgId: role === Role.SUPER_ADMIN ? null : organization.id } });
          const login = await fixtureMfaLogin(http, tx, { email, password });
          const jwt = login.body.accessToken;
          assert.equal(typeof jwt, 'string');
          await http.get('/api/v1/auth/me').auth(jwt, { type: 'bearer' }).expect(200);
          await http.post('/api/v1/auth/forgot-password').send({ email: email.toUpperCase() }).expect(200);
          const reset = await tx.passwordResetToken.findFirstOrThrow({ where: { userId: user.id } });
          // SCAN can return an empty intermediate batch even for this isolated namespace.
          for (let scan = 0; scan < 100 && !await redis.get('recovery:local-inbox:' + reset.id); scan++) await worker.poll();
          const envelope = await redis.get('recovery:local-inbox:' + reset.id);
          assert.ok(envelope, 'Local email capture must receive recovery message');
          const mail = JSON.parse(crypto.open(reset.id, envelope));
          const token = new URL(mail.url).hash.slice(1);
          assert.equal(mail.to, email);
          assert.notEqual(reset.tokenHash, token);
          await http.post('/api/v1/auth/reset-password').send({ token, password: 'short' }).expect(400);
          await http.post('/api/v1/auth/reset-password').send({ token, password: nextPassword }).expect(200);
          await http.post('/api/v1/auth/reset-password').send({ token, password: nextPassword }).expect(400);
          await http.post('/api/v1/auth/login').send({ email, password }).expect(401);
          await fixtureMfaLogin(http, tx, { email, password: nextPassword });
          await http.get('/api/v1/auth/me').auth(jwt, { type: 'bearer' }).expect(401);
          const updated = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
          assert.equal(updated.role, role);
          assert.equal(updated.orgId, user.orgId);
          assert.equal(updated.activationStatus, 'ACTIVE');
          assert.equal(updated.authVersion, 1);
          await http.post('/api/v1/auth/forgot-password').send({ email }).expect(200);
          const expiring = await tx.passwordResetToken.findFirstOrThrow({ where: { userId: user.id, consumedAt: null } });
          for (let scan = 0; scan < 100 && !await redis.get('recovery:local-inbox:' + expiring.id); scan++) await worker.poll();
          const expiredMail = JSON.parse(crypto.open(expiring.id, (await redis.get('recovery:local-inbox:' + expiring.id))!));
          await tx.passwordResetToken.update({ where: { id: expiring.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
          await http.post('/api/v1/auth/reset-password').send({ token: new URL(expiredMail.url).hash.slice(1), password: randomUUID() }).expect(400);
          await tx.user.update({ where: { id: user.id }, data: { activationStatus: 'PENDING_ACTIVATION', isActive: false } });
          const count = await tx.passwordResetToken.count({ where: { userId: user.id } });
          await http.post('/api/v1/auth/forgot-password').send({ email }).expect(200);
          assert.equal(await tx.passwordResetToken.count({ where: { userId: user.id } }), count);
          await http.post('/api/v1/auth/login').send({ email, password: nextPassword }).expect(401);
          verified++;
          console.log(`${role}: login, encrypted local email, reset, replay rejection, session revocation PASS`);
        }
      } finally { await app.close(); }
      throw rollback;
    }, { timeout: 120000 });
  } catch (error) { if (error !== rollback) throw error; }
  finally {
    await prisma.$disconnect();
    let cursor = '0';
    do {
      const [next, keys] = await liveRedis.scan(cursor, 'MATCH', namespace + '*', 'COUNT', 1000);
      cursor = next;
      if (keys.length) await liveRedis.del(...keys);
    } while (cursor !== '0');
    await liveRedis.quit();
  }
  const verify = new PrismaClient();
  try {
    const after = await Promise.all([verify.user.count(), verify.organization.count(), verify.auditLog.count(), verify.passwordResetToken.count()]);
    assert.deepEqual(after, before);
    assert.equal(verified, 5);
    console.log('Rollback verified: existing users, organizations, audit logs and reset-token counts unchanged.');
  } finally { await verify.$disconnect(); }
}
main().catch((error) => { console.error('Recovery integration verification FAILED:', error.name, error.code ?? '', String(error.message).replace(/postgres(?:ql)?:\/\/[^\s]+/g, '[redacted database URL]').slice(0, 1800)); process.exitCode = 1; });

