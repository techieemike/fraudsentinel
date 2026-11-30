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
  assert.equal(process.env.PHONE_LOGIN_ROLLBACK_TEST, '1', 'Set PHONE_LOGIN_ROLLBACK_TEST=1 explicitly.');
  const prisma = new PrismaClient();
  const liveRedis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 1 });
  liveRedis.on('error', () => undefined);
  const namespace = 'recovery:test:' + randomUUID() + ':';
  const before = await Promise.all([prisma.user.count(), prisma.organization.count(), prisma.auditLog.count(), prisma.passwordResetToken.count()]);
  const rollback = new Error('ROLLBACK_TEST_ONLY');
  let verified = 0;
  try {
    await prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({ data: { name: 'Rollback phone test', slug: 'phone-test-' + randomUUID() } });
      const otherOrganization = await tx.organization.create({ data: { name: 'Rollback other tenant', slug: 'phone-other-' + randomUUID() } });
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
        .overrideProvider(ConfigService).useValue(new ConfigService({ ...process.env, NODE_ENV: 'test', PHONE_LOGIN_SMS_ENABLED: 'false', PASSWORD_RESET_EMAIL_ENDPOINT: '' }))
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
          const phone = '+1555' + String(100000000 + verified);
          const user = await tx.user.create({ data: { email, phone, password: await argon2.hash(password), name: 'Rollback recovery test', role, orgId: role === Role.SUPER_ADMIN ? null : organization.id } });
          const login = await fixtureMfaLogin(http, tx, { email, password });
          let jwt = login.body.accessToken;
          assert.equal(typeof jwt, 'string');
          await http.get('/api/v1/auth/me').auth(jwt, { type: 'bearer' }).expect(200);
          await http.post('/api/v1/auth/login').send({ identifier: phone, password }).expect(401);
          await http.post('/api/v1/auth/phone/request').send({ phone, password }).expect(401);
          await http.post('/api/v1/auth/phone/request').auth(jwt, { type: 'bearer' }).send({ phone, password: 'incorrect' }).expect(401);
          await http.post('/api/v1/auth/phone/request').auth(jwt, { type: 'bearer' }).send({ phone, password }).expect(202);
          const phoneCrypto = new OnboardingCrypto(createHash('sha256').update('fraudsentinel/phone-login/v1\0' + process.env.JWT_SECRET).digest('hex'));
          const captured = await redis.get('phone-login:local-inbox:' + user.id);
          assert.ok(captured);
          let sms = JSON.parse(phoneCrypto.open(user.id, captured));
          assert.equal(sms.phone, phone);
          const otherUser = await tx.user.create({ data: { email: `other-${randomUUID()}@example.invalid`, password: user.password,
            name: 'Other tenant verification fixture', role: Role.VIEWER, orgId: otherOrganization.id } });
          const otherLogin = await fixtureMfaLogin(http, tx, { email: otherUser.email, password });
          await http.post('/api/v1/auth/phone/confirm').auth(otherLogin.body.accessToken, { type: 'bearer' }).send({ code: sms.code }).expect(400);
          const wrongCode = sms.code === '000000' ? '111111' : '000000';
          await http.post('/api/v1/auth/phone/confirm').auth(jwt, { type: 'bearer' }).send({ code: wrongCode }).expect(400);
          if (role === Role.SUPER_ADMIN || role === Role.ADMIN) {
            if (role === Role.SUPER_ADMIN) {
              for (let attempt = 0; attempt < 4; attempt++) await http.post('/api/v1/auth/phone/confirm').auth(jwt, { type: 'bearer' }).send({ code: wrongCode }).expect(400);
            } else {
              await liveRedis.pexpire(namespace + 'phone-login:challenge:' + user.id, 1);
              await new Promise(resolve => setTimeout(resolve, 10));
            }
            await http.post('/api/v1/auth/phone/confirm').auth(jwt, { type: 'bearer' }).send({ code: sms.code }).expect(400);
            await http.post('/api/v1/auth/phone/request').auth(jwt, { type: 'bearer' }).send({ phone, password }).expect(202);
            sms = JSON.parse(phoneCrypto.open(user.id, (await redis.get('phone-login:local-inbox:' + user.id))!));
          }
          if (role === Role.VIEWER) {
            const concurrent = await Promise.all([1, 2].map(() => http.post('/api/v1/auth/phone/confirm').auth(jwt, { type: 'bearer' }).send({ code: sms.code })));
            assert.equal(concurrent.filter(result => result.status === 200).length, 1);
            assert.ok(concurrent.every(result => [200, 400, 401].includes(result.status)));
          } else await http.post('/api/v1/auth/phone/confirm').auth(jwt, { type: 'bearer' }).send({ code: sms.code }).expect(200);
          await http.get('/api/v1/auth/me').auth(jwt, { type: 'bearer' }).expect(401);
          const phoneLogin = await fixtureMfaLogin(http, tx, { identifier: phone, password });
          jwt = phoneLogin.body.accessToken;
          assert.equal(phoneLogin.body.user.id, user.id);
          assert.equal(phoneLogin.body.user.orgId, user.orgId);
          assert.equal(phoneLogin.body.user.role, role);
          // PostgreSQL savepoints verify constraints without aborting the outer rollback fixture.
          for (const collision of [{ email: email.toUpperCase(), phone: null }, { email: `other-${randomUUID()}@example.invalid`, phone }]) {
            await tx.$executeRawUnsafe('SAVEPOINT identity_collision');
            let rejected = false;
            try {
              await tx.user.create({ data: { ...collision, name: 'Other tenant collision test', password: user.password, role: Role.VIEWER, orgId: otherOrganization.id } });
            } catch (error) { rejected = (error as { code: string }).code === 'P2002'; }
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT identity_collision');
            await tx.$executeRawUnsafe('RELEASE SAVEPOINT identity_collision');
            assert.ok(rejected, 'Normalized identities must remain globally unique across tenants');
          }
          await fixtureMfaLogin(http, tx, { identifier: email.toUpperCase(), password });
          await http.post('/api/v1/auth/login').send({ identifier: phone, password: 'incorrect' }).expect(401);
          await http.post('/api/v1/auth/phone/confirm').auth(jwt, { type: 'bearer' }).send({ code: sms.code }).expect(400);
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
          await fixtureMfaLogin(http, tx, { identifier: phone, password: nextPassword });
          if (user.orgId) {
            await tx.organization.update({ where: { id: organization.id }, data: { isActive: false } });
            for (const identifier of [email, phone]) await http.post('/api/v1/auth/login').send({ identifier, password: nextPassword }).expect(401);
            await tx.organization.update({ where: { id: organization.id }, data: { isActive: true } });
          }
          await tx.user.update({ where: { id: user.id }, data: { isActive: false } });
          for (const identifier of [email, phone]) await http.post('/api/v1/auth/login').send({ identifier, password: nextPassword }).expect(401);
          await tx.user.update({ where: { id: user.id }, data: { isActive: true } });
          await http.get('/api/v1/auth/me').auth(jwt, { type: 'bearer' }).expect(401);
          const updated = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
          assert.equal(updated.role, role);
          assert.equal(updated.orgId, user.orgId);
          assert.equal(updated.activationStatus, 'ACTIVE');
          assert.equal(updated.authVersion, 2);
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
          await http.post('/api/v1/auth/login').send({ identifier: phone, password: nextPassword }).expect(401);
          verified++;
          console.log(`${role}: email + verified phone, local SMS ownership, reset compatibility, pending denial, session revocation PASS`);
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

