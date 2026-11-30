// Real HTTP -> Next.js -> NestJS -> PostgreSQL + Redis. Synthetic DB writes always roll back.
import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PrismaClient, Role } from '@prisma/client';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import * as argon2 from 'argon2';
import Redis from 'ioredis';
import { AuthModule } from '../src/auth/auth.module';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';
import { RecoveryEmailWorker } from '../src/auth/recovery-email.worker';
import { OnboardingCrypto } from '../src/onboarding/onboarding-crypto';
import { MfaService } from '../src/auth/mfa.service';
import { OnboardingModule } from '../src/onboarding/onboarding.module';
import { OnboardingEmailWorker } from '../src/onboarding/onboarding-email.worker';
import { JwtService } from '@nestjs/jwt';
import { AuditLogsModule } from '../src/audit-logs/audit-logs.module';
import { TransactionsController } from '../src/transactions/transactions.controller';
import { TransactionsService } from '../src/transactions/transactions.service';
import { TransactionIngestionService } from '../src/transactions/transaction-ingestion.service';
import { RiskThresholdsService } from '../src/transactions/risk-thresholds.service';
import { StreamOperationsService } from '../src/transactions/stream-operations.service';
import { MerchantsController } from '../src/merchants/merchants.controller';
import { MerchantsService } from '../src/merchants/merchants.service';
import { TenantsModule } from '../src/tenants/tenants.module';

async function main() {
  assert.equal(process.env.PHONE_STACK_ROLLBACK_TEST, '1');
  const prisma = new PrismaClient();
  const realRedis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 1 });
  realRedis.on('error', () => undefined);
  const prefix = 'phone-stack-test:' + randomUUID() + ':';
  async function snapshot() {
    const tables = await prisma.$queryRawUnsafe<Array<{ tablename: string }>>("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename");
    const data: Record<string, unknown> = {};
    for (const { tablename } of tables) {
      const table = '"' + tablename.replaceAll('"', '""') + '"';
      data[tablename] = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS records,md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY md5(to_jsonb(t)::text)),'')) AS digest FROM public.${table} t`);
    }
    return data;
  }
  const before = await snapshot();
  const rollback = new Error('ROLLBACK_STACK_FIXTURES');
  let completed = 0;
  try {
    await prisma.$transaction(async tx => {
      const redis = {
        eval: (script: string, count: number, ...args: Array<string | number>) => realRedis.eval(script, count, ...args.map((value, index) => index < count ? prefix + value : value)),
        set: (key: string, value: string, ...args: Array<string | number>) => realRedis.call('SET', prefix + key, value, ...args),
        get: (key: string) => realRedis.get(prefix + key), del: (key: string) => realRedis.del(prefix + key),
      };
      const database = new Proxy(tx, { get(target, property) { return property === '$transaction' ? (fn: ((client: typeof tx) => unknown) | Array<Promise<unknown>>) => Array.isArray(fn) ? Promise.all(fn) : fn(tx) : Reflect.get(target, property); } });
      const config = new ConfigService({ ...process.env, NODE_ENV: 'test', PHONE_LOGIN_SMS_ENABLED: 'false', PASSWORD_RESET_EMAIL_ENDPOINT: '' });
      const module = await Test.createTestingModule({ imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), PrismaModule, AuthModule, AuditLogsModule, OnboardingModule, TenantsModule],
        controllers: [TransactionsController, MerchantsController], providers: [TransactionsService, MerchantsService,
          { provide: TransactionIngestionService, useValue: {} }, { provide: RiskThresholdsService, useValue: {} }, { provide: StreamOperationsService, useValue: {} }] })
        .overrideProvider(ConfigService).useValue(config).overrideProvider(PrismaService).useValue(database)
        .overrideProvider(RedisService).useValue({ getClient: () => redis }).overrideProvider(RecoveryEmailWorker).useValue({}).overrideProvider(OnboardingEmailWorker).useValue({}).compile();
      const api = module.createNestApplication({ logger: false });
      api.setGlobalPrefix('api/v1');
      api.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
      await api.listen(0, '127.0.0.1');
      const originalUpstream = process.env.API_INTERNAL_URL;
      process.env.API_INTERNAL_URL = await api.getUrl();
      const next = createRequire(path.resolve('../web/package.json'))('next');
      let web: any;
      const server = createServer((req, res) => web.getRequestHandler()(req, res));
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      web = next({ dev: false, dir: path.resolve('../web'), quiet: true, hostname: 'localhost', port: address.port });
      try {
        await web.prepare();
        const origin = `http://localhost:${address.port}`;
        const crypto = new OnboardingCrypto(createHash('sha256').update('fraudsentinel/phone-login/v1\0' + process.env.JWT_SECRET).digest('hex'));
        const org = await tx.organization.create({ data: { name: 'Full stack rollback fixture', slug: 'phone-stack-' + randomUUID() } });
        const otherOrg = await tx.organization.create({ data: { name: 'Other isolated tenant', slug: 'other-stack-' + randomUUID() } });
        const owned = await tx.merchant.create({ data: { orgId: org.id, name: 'Owned fixture merchant', email: 'owned@example.invalid' } });
        const unowned = await tx.merchant.create({ data: { orgId: org.id, name: 'Unowned fixture merchant', email: 'unowned@example.invalid' } });
        const foreign = await tx.merchant.create({ data: { orgId: otherOrg.id, name: 'Foreign fixture merchant', email: 'foreign@example.invalid' } });
        const fixtureRows: Array<{ orgId: string; merchantId: string; transactionRef: string; amount: number; currency: string; riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' }> = [];
        for (const riskLevel of ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const) {
          for (let i = 0; i < (riskLevel === 'LOW' ? 26 : 2); i++) fixtureRows.push({ orgId: org.id, merchantId: owned.id, transactionRef: `${riskLevel}-${i}`, amount: 100, currency: 'USD', riskLevel });
        }
        fixtureRows.push({ orgId: org.id, merchantId: unowned.id, transactionRef: 'unowned', amount: 100, currency: 'USD', riskLevel: 'LOW' },
          { orgId: otherOrg.id, merchantId: foreign.id, transactionRef: 'foreign', amount: 100, currency: 'USD', riskLevel: 'HIGH' });
        await tx.transaction.createMany({ data: fixtureRows });
        const foreignTransaction = await tx.transaction.findFirstOrThrow({ where: { orgId: otherOrg.id } });
        await tx.auditLog.createMany({ data: Array.from({ length: 32 }, (_, i) => ({ orgId: org.id, action: 'TASK_AUDIT_SAMPLE', entity: 'User', entityId: 'fixture-' + i,
          metadata: { password: 'SENSITIVE_FIXTURE', nested: { otp: '123456' }, safe: 'kept' } })) });
        await tx.auditLog.create({ data: { orgId: otherOrg.id, action: 'TASK_AUDIT_SAMPLE', entity: 'User' } });
        await tx.auditLog.create({ data: { orgId: null, action: 'TASK_AUDIT_PLATFORM', entity: 'PlatformSetting' } });
        await tx.permission.createMany({ data: [Role.ADMIN, Role.ANALYST, Role.MERCHANT_OWNER, Role.VIEWER].flatMap(role => ['transactions.read', 'merchants.read'].map(action => ({ role, action, orgId: org.id }))) });
        async function get(route: string, cookie = '') {
          const response = await fetch(origin + route, { headers: cookie ? { cookie } : {}, redirect: 'manual', signal: AbortSignal.timeout(20000) });
          const text = await response.text(); let body: any; try { body = JSON.parse(text); } catch { body = text; }
          return { status: response.status, body, location: response.headers.get('location'), cookie: response.headers.get('set-cookie') };
        }
        assert.equal((await get('/verify-phone')).status, 307);
        const invalidCookie = await get('/verify-phone', 'fs_access_token=invalid');
        assert.equal(invalidCookie.status, 307); assert.ok(invalidCookie.location?.includes('/api/auth/session-expired'));
        async function postRaw(route: string, data: unknown, cookie = '') {
          const response = await fetch(origin + route, { method: 'POST', headers: { origin, 'x-forwarded-host': new URL(origin).host, 'x-forwarded-proto': 'http', 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(data), signal: AbortSignal.timeout(20000) });
          const text = await response.text();
          let body: Record<string, any>;
          try { body = JSON.parse(text); } catch { throw new Error(`Non-JSON response at ${route}: HTTP ${response.status}`); }
          return { status: response.status, body, cookie: response.headers.get('set-cookie')?.split(';')[0] || '', headers: response.headers };
        }
        const roleSessions = new Map<Role, string>();
        const fixtureIdentities = new Map<Role, { id: string; email: string; password: string }>();
        const mfaSecrets = new Map<string, Buffer>();
        function decodeKey(key: string) {
          let bits = ''; for (const character of key) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(character).toString(2).padStart(5, '0');
          return Buffer.from(bits.match(/.{8}/g)!.map(value => parseInt(value, 2)));
        }
        function authenticatorCode(secret: Buffer) {
          const count = Buffer.alloc(8); count.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
          const digest = createHmac('sha1', secret).update(count).digest(); return String((digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0');
        }
        async function post(route: string, data: any, cookie = '') {
          const response = await postRaw(route, data, cookie);
          if (route !== '/api/auth/login' || !response.body.mfaRequired) return response;
          assert.equal(response.body.destination, undefined); assert.equal(response.body.accessToken, undefined);
          const identifier = data.identifier ?? data.email;
          const user = await tx.user.findFirstOrThrow({ where: { OR: [{ email: identifier }, { phone: identifier }] } });
          assert.equal((await get('/api/auth/me', response.cookie)).status, 401, 'Restricted challenge cannot access operational APIs');
          let challenge = response;
          if (response.body.mode === 'ENROLL') {
            const setup = await postRaw('/api/auth/mfa/setup', {}, response.cookie); assert.equal(setup.status, 200);
            assert.match(setup.body.qrCode, /^data:image\/png;base64,/);
            const secret = decodeKey(setup.body.manualKey); mfaSecrets.set(user.id, secret);
            const enrollment = await postRaw('/api/auth/mfa/enroll', { code: authenticatorCode(secret) }, response.cookie);
            assert.equal(enrollment.status, 200); assert.equal(enrollment.body.recoveryCodes.length, 10); assert.equal(enrollment.body.accessToken, undefined);
            challenge = await postRaw('/api/auth/login', data); assert.equal(challenge.body.mode, 'LOGIN');
          }
          // Reset only a synthetic fixture counter BETWEEN independent scenarios, avoiding a 30s wait per test.
          // Replay is tested separately with the same challenge, and production counters are never modified.
          await tx.mfaCredential.updateMany({ where: { userId: user.id }, data: { lastCounter: null } });
          const verified = await postRaw('/api/auth/mfa/verify', { code: authenticatorCode(mfaSecrets.get(user.id)!) }, challenge.cookie);
          assert.equal(verified.status, 200, 'Real authenticator verification');
          const repeated = await postRaw('/api/auth/mfa/verify', { code: authenticatorCode(mfaSecrets.get(user.id)!) }, challenge.cookie);
          assert.equal(repeated.status, 401, 'Consumed MFA challenge cannot be replayed');
          return verified;
        }
        const destinations = { SUPER_ADMIN: '/dashboard', ADMIN: '/tenant', ANALYST: '/analyst', MERCHANT_OWNER: '/merchant', VIEWER: '/viewer' };
        for (const role of Object.values(Role)) {
          const email = `stack-${randomUUID()}@example.invalid`; const password = randomUUID();
          const phone = '+1556' + String(100000000 + completed);
          const user = await tx.user.create({ data: { name: 'Full stack auth fixture', email, phone, password: await argon2.hash(password), role, orgId: role === Role.SUPER_ADMIN ? null : org.id } });
          if (role === Role.MERCHANT_OWNER) await tx.merchantOwnership.create({ data: { orgId: org.id, merchantId: owned.id, userId: user.id } });
          const login = await post('/api/auth/login', { identifier: email, password });
          assert.equal(login.status, 200, 'Email login: ' + JSON.stringify(login.body)); assert.equal(login.body.destination, destinations[role]); assert.ok(login.cookie);
          assert.equal(login.body.user.phoneLoginEnabled, false);
          const now = Math.floor(Date.now() / 1000);
          const credential = await tx.mfaCredential.findFirstOrThrow({ where: { userId: user.id, revokedAt: null } });
          const jwt = api.get(JwtService);
          const eightMinuteToken = await jwt.signAsync({ sub: user.id, email, authVersion: 1, mfa: true, mfaCredentialId: credential.id, iat: now - 8 * 60 });
          const expiredToken = await jwt.signAsync({ sub: user.id, email, authVersion: 1, mfa: true, mfaCredentialId: credential.id, iat: now - 16 * 60 });
          assert.equal((await get('/verify-phone', 'fs_access_token=' + eightMinuteToken)).status, 200);
          const expiredPage = await get('/verify-phone', 'fs_access_token=' + expiredToken);
          assert.equal(expiredPage.status, 307); assert.ok(expiredPage.location?.includes('/api/auth/session-expired'));
          const expiredRedirect = await get('/api/auth/session-expired', 'fs_access_token=' + expiredToken);
          assert.ok(expiredRedirect.cookie?.includes('Max-Age=0'));
          if (role === Role.SUPER_ADMIN || role === Role.ADMIN) {
            const base = '/api/audit-logs?action=TASK_AUDIT_SAMPLE&pageSize=10';
            const first = await get(base + '&page=1' + (role === Role.SUPER_ADMIN ? '&orgId=' + org.id : ''), login.cookie);
            const second = await get(base + '&page=2' + (role === Role.SUPER_ADMIN ? '&orgId=' + org.id : ''), login.cookie);
            assert.equal(first.status, 200); assert.equal(second.status, 200); assert.equal(first.body.pagination.total, 32);
            assert.ok(first.body.data.every((row: any) => row.orgId === org.id));
            assert.ok(second.body.data.every((row: any) => !first.body.data.some((prior: any) => prior.id === row.id)));
            assert.ok(second.body.data.every((row: any) => row.orgId === org.id));
            assert.equal(first.body.data[0].metadata.password, '[REDACTED]'); assert.ok(!JSON.stringify(first.body).includes('SENSITIVE_FIXTURE'));
            if (role === Role.ADMIN) {
              assert.equal((await get(base + '&orgId=' + otherOrg.id, login.cookie)).status, 403);
              assert.equal((await get(base + '&scope=PLATFORM', login.cookie)).status, 403);
              assert.equal((await get(base + '&search=Other%20isolated%20tenant', login.cookie)).body.pagination.total, 0);
              assert.equal((await get(base + '&page=1000', login.cookie)).body.data.length, 0);
            } else {
              assert.equal((await get(base, login.cookie)).body.pagination.total, 33);
              const platform = await get('/api/audit-logs?scope=PLATFORM&action=TASK_AUDIT_PLATFORM', login.cookie);
              assert.equal(platform.body.pagination.total, 1); assert.equal(platform.body.data[0].orgId, null);
            }
            const actorRow = await tx.auditLog.create({ data: { orgId: user.orgId, userId: user.id, action: 'TASK_ACTOR_EVENT', entity: 'User' } });
            const actorFilter = await get('/api/audit-logs?actorId=' + user.id + '&action=TASK_ACTOR_EVENT&from=' + new Date().toISOString().slice(0, 10), login.cookie);
            assert.equal(actorFilter.status, 200); assert.equal(actorFilter.body.data[0].id, actorRow.id);
            const forbiddenAuditWrite = await fetch((await api.getUrl()) + '/api/v1/audit-logs', { method: 'POST', headers: { Authorization: 'Bearer ' + login.cookie.split('=')[1], 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'MUST_NOT_CREATE' }) });
            assert.equal(forbiddenAuditWrite.status, 404); await forbiddenAuditWrite.body?.cancel();
          } else assert.equal((await get('/api/audit-logs', login.cookie)).status, 403);
          if (role !== Role.SUPER_ADMIN) {
            const summary = await get('/api/transactions/stats', login.cookie); assert.equal(summary.status, 200);
            const expected = role === Role.MERCHANT_OWNER ? 32 : 33;
            assert.equal(summary.body.totalTransactions, expected);
            for (const risk of ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']) {
              const result = await get('/api/transactions?riskLevel=' + risk + '&pageSize=1', login.cookie);
              assert.equal(result.status, 200); assert.equal(result.body.pagination.total, summary.body.risk[risk.toLowerCase()]);
              assert.ok(result.body.data.every((row: any) => row.orgId === org.id && row.riskLevel === risk));
              if (role === Role.MERCHANT_OWNER) assert.ok(result.body.data.every((row: any) => row.merchantId === owned.id));
            }
            const all = await get('/api/transactions?pageSize=25', login.cookie); const next = await get('/api/transactions?pageSize=25&page=2', login.cookie);
            assert.equal(all.body.pagination.total, expected); assert.equal(next.body.data.length, expected - 25);
            assert.ok(next.body.data.every((row: any) => !all.body.data.some((prior: any) => prior.id === row.id)));
            assert.equal((await get('/api/transactions/' + foreignTransaction.id, login.cookie)).status, 404);
            const merchants = await get('/api/merchants', login.cookie); assert.equal(merchants.status, 200);
            assert.ok(merchants.body.every((row: any) => row.orgId === org.id));
            if (role === Role.MERCHANT_OWNER) assert.equal(merchants.body.length, 1);
            if (role === Role.VIEWER || role === Role.MERCHANT_OWNER) {
              const deniedWrite = await fetch((await api.getUrl()) + '/api/v1/transactions/' + all.body.data[0].id + '/review', {
                method: 'PATCH', headers: { Authorization: 'Bearer ' + login.cookie.split('=')[1], 'Content-Type': 'application/json' }, body: JSON.stringify({ reviewedNote: 'must not write' }),
              }); assert.equal(deniedWrite.status, 403); await deniedWrite.body?.cancel();
            }
          }
          const initialProfile = await fetch(origin + '/api/auth/me', { headers: { cookie: login.cookie }, signal: AbortSignal.timeout(20000) });
          assert.equal(initialProfile.status, 200); assert.equal((await initialProfile.json()).user.phoneLoginEnabled, false);
          assert.equal((await post('/api/auth/login', { identifier: phone, password })).status, 401);
          const requested = await post('/api/auth/phone/request', { phone, password }, login.cookie);
          assert.equal(requested.status, 202, JSON.stringify(requested.body));
          const sealed = await redis.get('phone-login:local-inbox:' + user.id); assert.ok(sealed);
          let { code } = JSON.parse(crypto.open(user.id, sealed));
          if (role === Role.SUPER_ADMIN) {
            await realRedis.pexpire(prefix + 'phone-login:challenge:' + user.id, 1); await new Promise(resolve => setTimeout(resolve, 10));
            assert.equal((await post('/api/auth/phone/confirm', { code }, login.cookie)).status, 400);
            assert.equal((await get('/verify-phone', login.cookie)).status, 200);
            assert.equal((await post('/api/auth/phone/request', { phone, password }, login.cookie)).status, 202);
            code = JSON.parse(crypto.open(user.id, (await redis.get('phone-login:local-inbox:' + user.id))!)).code;
          }
          assert.equal((await post('/api/auth/phone/confirm', { code }, 'fs_access_token=' + expiredToken)).status, 401);
          const confirmed = await post('/api/auth/phone/confirm', { code }, login.cookie);
          assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body)); assert.equal(confirmed.cookie, 'fs_access_token=');
          assert.equal((await get('/verify-phone', login.cookie)).status, 307);
          const stored = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
          assert.equal(stored.phoneVerifiedNumber, phone); assert.ok(stored.phoneVerifiedAt); assert.equal(stored.authVersion, 2);
          const oldSession = await fetch(origin + '/api/auth/me', { headers: { cookie: login.cookie }, signal: AbortSignal.timeout(20000) });
          assert.equal(oldSession.status, 401); await oldSession.body?.cancel();
          const phoneLogin = await post('/api/auth/login', { identifier: phone, password });
          assert.equal(phoneLogin.status, 200); assert.equal(phoneLogin.body.destination, destinations[role]);
          assert.equal(phoneLogin.body.user.phoneLoginEnabled, true);
          const verifiedProfile = await fetch(origin + '/api/auth/me', { headers: { cookie: phoneLogin.cookie }, signal: AbortSignal.timeout(20000) });
          assert.equal(verifiedProfile.status, 200); assert.equal((await verifiedProfile.json()).user.phoneLoginEnabled, true);
          const emailAgain = await post('/api/auth/login', { identifier: email, password });
          assert.equal(emailAgain.status, 200); assert.equal(emailAgain.body.user.phoneLoginEnabled, true);
          assert.equal(phoneLogin.body.user.orgId, user.orgId); assert.equal(phoneLogin.body.user.id, user.id);
          const replay = await post('/api/auth/phone/confirm', { code }, phoneLogin.cookie); assert.equal(replay.status, 400);
          const logout = await post('/api/auth/logout', {}, phoneLogin.cookie); assert.equal(logout.status, 200); assert.equal(logout.cookie, 'fs_access_token=');
          const signedOut = await fetch(origin + '/api/auth/me', { signal: AbortSignal.timeout(20000) }); assert.equal(signedOut.status, 401); await signedOut.body?.cancel();
          fixtureIdentities.set(role, { id: user.id, email, password });
          roleSessions.set(role, emailAgain.cookie);
          completed++;
          console.log(`${role}: REAL Next proxy -> Nest API -> PostgreSQL/Redis confirmation, phone login, role redirect, old-session rejection and logout PASS`);
        }
        // Same real stack, now exercising invitation/contact/MFA/approval/outbox integration.
        config.set('APP_PUBLIC_URL', origin);
        const delivery = new OnboardingEmailWorker(config, database as unknown as PrismaService, { getClient: () => redis } as unknown as RedisService);
        const onboardingCrypto = new OnboardingCrypto(process.env.ONBOARDING_KEY!);
        const adminCookie = roleSessions.get(Role.ADMIN)!;
        const platformCookie = roleSessions.get(Role.SUPER_ADMIN)!;
        const platformPage = await get('/dashboard/onboarding', platformCookie);
        assert.equal(platformPage.status, 200);
        for (const heading of ['Platform Invitations', 'Platform Approval Queue', 'MFA Recovery']) assert.ok(platformPage.body.includes(heading), 'Refined platform page section: ' + heading);
        assert.ok(!platformPage.body.includes('Existing organisation'), 'Platform invitations contain no organisation selector');
        assert.equal((await post('/api/onboarding/manage/invitations', { role: 'VIEWER', kind: 'TEAM', capacity: 1, orgId: otherOrg.id }, adminCookie)).status, 403);
        assert.equal((await post('/api/onboarding/manage/invitations', { role: 'SUPER_ADMIN', kind: 'TEAM', capacity: 1 }, adminCookie)).status, 403);
        assert.equal((await post('/api/onboarding/manage/invitations', { role: 'VIEWER', kind: 'TEAM', capacity: 1 }, roleSessions.get(Role.VIEWER)!)).status, 403);
        const legacyPlatformAdminInvite = await post('/api/onboarding/manage/invitations', { role: 'ADMIN', orgId: org.id, kind: 'TEAM', capacity: 1 }, platformCookie);
        assert.equal(legacyPlatformAdminInvite.status, 201, 'Existing backend SUPER_ADMIN tenant invitation capability remains compatible');
        const preservedInvitations = await get('/api/onboarding/manage/invitations?page=1', platformCookie);
        assert.ok(preservedInvitations.body.data.some((row: { id: string }) => row.id === legacyPlatformAdminInvite.body.id), 'Existing tenant invitations remain available in management history');
        // Separate independent synthetic platform reviewer, enrolled using the real login flow.
        const reviewerEmail = 'reviewer-' + randomUUID() + '@example.invalid', reviewerPassword = randomUUID();
        await tx.user.create({ data: { name: 'Independent platform reviewer', email: reviewerEmail, password: await argon2.hash(reviewerPassword), role: Role.SUPER_ADMIN } });
        await redis.del('mfa:limit:password-ip:' + createHash('sha256').update('::ffff:127.0.0.1').digest('hex'));
        await redis.del('mfa:limit:password-ip:' + createHash('sha256').update('127.0.0.1').digest('hex'));
        const reviewer = await post('/api/auth/login', { identifier: reviewerEmail, password: reviewerPassword }); assert.equal(reviewer.status, 200);
        let n = 0;
        const scenarios = [
          ...Object.values(Role).map(role => ({ role, initial: false, rejected: false })),
          { role: Role.ADMIN, initial: true, rejected: false },
          { role: Role.ADMIN, initial: false, rejected: true },
        ].filter(({ role }) => process.env.ONBOARDING_MEMBER_ONLY !== '1' || ![Role.ADMIN, Role.SUPER_ADMIN].includes(role as 'ADMIN' | 'SUPER_ADMIN'));
        for (const { role, initial, rejected } of scenarios) {
          const issuerCookie = role === Role.SUPER_ADMIN ? platformCookie : adminCookie;
          const email = 'applicant-' + randomUUID() + '@example.invalid', phone = '+15579999999' + n++, password = randomUUID();
          let issued: { status: number; body: { id: string; link: string } };
          let expectedOrgId = role === Role.SUPER_ADMIN ? null : org.id;
          if (initial) {
            const created = await post('/api/tenants', { name: 'Initial administrator fixture', slug: 'new-org-' + randomUUID(), organizationEmail: 'contact-' + randomUUID() + '@example.invalid', organizationPhone: '+15578887777', adminName: 'Verified applicant', adminEmail: email, adminPhone: phone }, platformCookie);
            assert.equal(created.status, 201, 'Existing Create Organisation API');
            expectedOrgId = created.body.tenant.id;
            const invitation = await tx.onboardingInvitation.findUniqueOrThrow({ where: { id: created.body.tenant.invitation.id } });
            assert.equal(invitation.kind, 'INITIAL_ADMIN');
            const pending = await tx.user.findUniqueOrThrow({ where: { id: invitation.targetUserId! } });
            assert.equal(pending.isActive, false); assert.equal(pending.activationStatus, 'PENDING_ACTIVATION');
            assert.equal(await argon2.verify(pending.password, password), false, 'Initial administrator has no administrator-supplied password');
            issued = { status: 201, body: { id: invitation.id, link: onboardingCrypto.open(invitation.id, invitation.encryptedLink!) } };
          } else {
            const response = await post('/api/onboarding/manage/invitations', { role, kind: 'TEAM', capacity: 1, hours: 24 }, issuerCookie);
            assert.equal(typeof response.body.id, 'string'); assert.equal(typeof response.body.link, 'string');
            issued = { status: response.status, body: { id: response.body.id, link: response.body.link } };
          }
          assert.equal(issued.status, 201, 'Invitation creation ' + role);
          const token = new URL(issued.body.link).hash.slice(1);
          const registered = await post('/api/onboarding/register', { token, name: 'Verified applicant', email, phone, password }); assert.equal(registered.status, 201);
          const session = registered.body.session;
          const candidate = await tx.user.findFirstOrThrow({ where: { email } }); assert.equal(candidate.orgId, expectedOrgId); assert.equal(candidate.isActive, false);
          assert.equal((await post('/api/auth/login', { identifier: email, password })).status, 401);
          const registration = await tx.onboardingRegistration.findUniqueOrThrow({ where: { userId: candidate.id } });
          for (const channel of ['EMAIL','SMS'] as const) {
            const requested = await post('/api/onboarding/contact/request', { session, channel }); assert.equal(requested.status, 202);
            const queued = await tx.onboardingMessage.findFirstOrThrow({ where: { invitationId: issued.body.id, channel, purpose: 'CONTACT_VERIFICATION' }, orderBy: { createdAt: 'desc' } });
            for (let attempt = 0; attempt < 10 && !await redis.get('onboarding:local-inbox:' + queued.id); attempt++) await delivery.deliverNext(channel);
            const captured = await redis.get('onboarding:local-inbox:' + queued.id); if (!captured) { const state = await tx.onboardingMessage.findUniqueOrThrow({ where: { id: queued.id }, select: { attempts: true, acceptedAt: true, failedAt: true, purpose: true } }); console.log('Local capture state:', state); } assert.ok(captured, 'Encrypted local development capture');
            const payload = JSON.parse(onboardingCrypto.open(queued.id, captured)); assert.equal(payload.registrationId, registration.id);
            const verified = await post('/api/onboarding/contact/verify', { session, channel, code: payload.code }); assert.equal(verified.status, 200);
            assert.equal((await post('/api/onboarding/contact/verify', { session, channel, code: payload.code })).status, 409);
          }
          const setup = await post('/api/onboarding/mfa/setup', { session }); assert.equal(setup.status, 200);
          const secret = decodeKey(setup.body.manualKey); mfaSecrets.set(candidate.id, secret);
          const submitted = await post('/api/onboarding/mfa/confirm', { session, code: authenticatorCode(secret) }); assert.equal(submitted.status, 200); assert.equal(submitted.body.recoveryCodes.length, 10);
          assert.equal(submitted.body.stage, role === Role.ADMIN || role === Role.SUPER_ADMIN ? 'PENDING_PLATFORM_APPROVAL' : 'PENDING_APPROVAL');
          if (role === Role.ADMIN || role === Role.SUPER_ADMIN) {
            const pendingQueue = await get('/api/onboarding/manage/applications?state=PENDING&page=1', platformCookie);
            assert.equal(pendingQueue.status, 200);
            const application = pendingQueue.body.data.find((row: { id: string }) => row.id === registration.id);
            assert.ok(application, 'Completed application automatically appears in platform Pending queue');
            assert.equal(application.applicant.email, email); assert.equal(application.role, role);
            assert.equal(application.requestedBy.id, fixtureIdentities.get(initial || role === Role.SUPER_ADMIN ? Role.SUPER_ADMIN : Role.ADMIN)!.id);
            assert.ok(application.emailVerified && application.phoneVerified && application.mfaEnabled);
          }
          assert.equal((await post('/api/auth/login', { identifier: phone, password })).status, 401);
          assert.equal((await post('/api/onboarding/manage/applications/' + registration.id + '/decision', { decision: 'APPROVED' }, roleSessions.get(Role.VIEWER)!)).status, 403);
          if (role === Role.ADMIN || role === Role.SUPER_ADMIN) assert.equal((await post('/api/onboarding/manage/applications/' + registration.id + '/decision', { decision: 'APPROVED' }, adminCookie)).status, initial || role === Role.SUPER_ADMIN ? 404 : 403);
          if (role === Role.SUPER_ADMIN) assert.equal((await post('/api/onboarding/manage/applications/' + registration.id + '/decision', { decision: 'APPROVED' }, platformCookie)).status, 403);
          const approver = role === Role.SUPER_ADMIN ? reviewer.cookie : role === Role.ADMIN ? platformCookie : adminCookie;
          const decisionValue = rejected ? 'REJECTED' : 'APPROVED';
          const expectedStage = rejected ? 'REJECTED' : 'ACTIVE';
          const decision = await post('/api/onboarding/manage/applications/' + registration.id + '/decision', { decision: decisionValue, note: 'Internal fixture review note' }, approver); assert.equal(decision.status, 201); assert.equal(decision.body.status, expectedStage);
          const repeated = await post('/api/onboarding/manage/applications/' + registration.id + '/decision', { decision: decisionValue }, approver); assert.equal(repeated.body.alreadyDecided, true);
          assert.equal(await tx.onboardingMessage.count({ where: { deduplicationKey: 'application:' + registration.id + ':' + decisionValue } }), 1);
          if (role === Role.ADMIN || role === Role.SUPER_ADMIN) {
            const history = await get('/api/onboarding/manage/applications?state=' + decisionValue + '&page=1', platformCookie);
            assert.equal(history.status, 200); assert.ok(history.body.data.some((row: { id: string }) => row.id === registration.id));
          }
          const status = await post('/api/onboarding/status', { session }); assert.equal(status.body.stage, expectedStage);
          const welcome = await tx.onboardingMessage.findFirstOrThrow({ where: { invitationId: issued.body.id, purpose: 'ACCOUNT_' + decisionValue } });
          for (let attempt = 0; attempt < 10 && !await redis.get('onboarding:local-inbox:' + welcome.id); attempt++) await delivery.deliverNext('EMAIL');
          const capture = await redis.get('onboarding:local-inbox:' + welcome.id); assert.ok(capture);
          const approvalEmail = JSON.parse(onboardingCrypto.open(welcome.id, capture));
          assert.ok(!approvalEmail.text.includes(password)); assert.ok(!approvalEmail.text.includes('Internal fixture review note'));
          const finalLogin = await post('/api/auth/login', { identifier: phone, password });
          if (rejected) {
            assert.equal(finalLogin.status, 401); assert.equal((await tx.user.findUniqueOrThrow({ where: { id: candidate.id } })).isActive, false);
          } else {
            assert.equal(approvalEmail.subject, 'Your FraudSentinel Account Has Been Approved'); assert.ok(approvalEmail.text.includes(origin));
            assert.equal(finalLogin.status, 200); assert.equal(finalLogin.body.destination, destinations[role]);
          }
          if (!initial) assert.equal((await post('/api/onboarding/register', { token, name: 'Extra applicant', email: 'extra-' + randomUUID() + '@example.invalid', phone: '+15578888888' + n, password })).status, 409, 'Completed registration permanently consumes its invitation slot');
          console.log(role + (initial ? ' initial organisation administrator' : ' invitation') + ': verification, MFA, queue/history, ' + decisionValue + ', safe notification and login/capacity checks PASS');
        }
        const recoveryTarget = fixtureIdentities.get(Role.VIEWER)!;
        const recoveryChallenge = await postRaw('/api/auth/login', { identifier: recoveryTarget.email, password: recoveryTarget.password });
        assert.equal(recoveryChallenge.body.mode, 'LOGIN');
        const recoveryRequest = await postRaw('/api/auth/mfa/reset-request', { reason: 'Synthetic fixture lost its authenticator and recovery codes.' }, recoveryChallenge.cookie);
        assert.equal(recoveryRequest.status, 200);
        const recoveryApprover = fixtureIdentities.get(Role.ADMIN)!;
        await tx.mfaCredential.updateMany({ where: { userId: recoveryApprover.id, revokedAt: null }, data: { lastCounter: null } });
        const reset = await post('/api/onboarding/manage/mfa-reset-requests/' + recoveryRequest.body.id + '/decision', {
          approved: true, code: authenticatorCode(mfaSecrets.get(recoveryApprover.id)!), evidence: 'Synthetic independent identity checks verified through established organisation procedures.',
        }, adminCookie);
        assert.equal(reset.status, 201); assert.equal(reset.body.status, 'APPROVED');
        assert.equal((await get('/api/auth/me', roleSessions.get(Role.VIEWER)!)).status, 401);
        assert.equal((await postRaw('/api/auth/login', { identifier: recoveryTarget.email, password: recoveryTarget.password })).body.mode, 'ENROLL');
        assert.equal(await tx.mfaCredential.count({ where: { userId: recoveryTarget.id, revokedAt: { not: null } } }), 1);
        console.log('Real password-authenticated MFA reset request, independent administrator TOTP, credential-history preservation, session invalidation and forced re-enrollment PASS');
      } finally {
        if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server!.close(() => resolve())); }
        await web.close(); await api.close();
        if (originalUpstream === undefined) delete process.env.API_INTERNAL_URL; else process.env.API_INTERNAL_URL = originalUpstream;
      }
      throw rollback;
    }, { timeout: 180000 });
  } catch (error) { if (error !== rollback) throw error; }
  finally {
    let cursor = '0';
    do { const [next, keys] = await realRedis.scan(cursor, 'MATCH', prefix + '*', 'COUNT', 1000); cursor = next; if (keys.length) await realRedis.del(...keys); } while (cursor !== '0');
    await realRedis.quit();
  }
  try { assert.equal(completed, 5); assert.deepEqual(await snapshot(), before); console.log('Every original database table signature is unchanged; synthetic fixtures rolled back.'); }
  finally { await prisma.$disconnect(); }
}
main().catch(error => { console.error('Full-stack verification FAILED:', error.name, String(error.message).replace(/postgres(?:ql)?:\/\/[^\s]+/g, '[redacted]').slice(0, 400)); process.exitCode = 1; });





