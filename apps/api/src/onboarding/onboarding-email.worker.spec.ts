import { ConfigService } from '@nestjs/config';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { PrismaService } from '../prisma/prisma.service';
import { newOnboardingToken, OnboardingCrypto } from './onboarding-crypto';
import { OnboardingEmailWorker } from './onboarding-email.worker';
import { RedisService } from '../redis/redis.service';

describe('onboarding email loopback delivery', () => {
  const key = 'ab'.repeat(32);
  const link = 'http://127.0.0.1:3001/onboarding#' + newOnboardingToken();
  const received: { key: string | undefined; body: string }[] = [];
  const tx = {
    $queryRawUnsafe: jest.fn(),
    onboardingMessage: { findUniqueOrThrow: jest.fn(), update: jest.fn() },
    onboardingChallenge: { findFirst: jest.fn() },
    auditLog: { create: jest.fn() },
  };
  const prisma = { $transaction: async (callback: (db: typeof tx) => unknown) => callback(tx) };
  let server: Server;
  let config: ConfigService;
  let worker: OnboardingEmailWorker;
  let status: number;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        received.push({ key: req.headers['idempotency-key'] as string, body });
        res.writeHead(status).end();
      });
    });
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    config = new ConfigService({
      NODE_ENV: 'test', ONBOARDING_KEY: key, ONBOARDING_PUBLIC_URL: 'http://127.0.0.1:3001',
      ONBOARDING_EMAIL_FROM: 'sender@example.com',
      ONBOARDING_EMAIL_ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}/capture`,
      ONBOARDING_SMS_FROM: 'FraudSentinel',
      ONBOARDING_SMS_ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}/capture`,
    });
    worker = new OnboardingEmailWorker(config, prisma as unknown as PrismaService);
  });

  afterAll(async () => {
    if (server?.listening) await new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    received.length = 0;
    status = 202;
    tx.$queryRawUnsafe.mockResolvedValue([{ id: 'message-a' }]);
    tx.onboardingMessage.findUniqueOrThrow.mockResolvedValue({
      id: 'message-a', purpose: 'INITIAL_ADMIN_INVITATION', orgId: 'tenant-a', invitationId: 'invite-a', attempts: 0,
      invitation: { revokedAt: null, org: { isActive: true } },
      expiresAt: new Date(Date.now() + 60_000),
      encryptedPayload: new OnboardingCrypto(key).seal('invite-a', JSON.stringify({
        to: 'admin@example.com', url: link,
      })),
    });
  });

  it('accepts a branded HTML and plain-text message over HTTP and clears the encrypted payload', async () => {
    await expect(worker.deliverNext()).resolves.toBe(true);
    expect(received).toHaveLength(1);
    expect(received[0].key).toBe('message-a');
    const body = JSON.parse(received[0].body);
    expect(body.to).toBe('admin@example.com');
    expect(body.html).toContain(link);
    expect(body.text).toContain(link);
    expect(tx.onboardingMessage.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ acceptedAt: expect.any(Date), encryptedPayload: null }),
    }));
    expect(JSON.stringify(tx.auditLog.create.mock.calls)).not.toContain(link);
  });

  it('reschedules a temporary failure and reuses the same idempotency key on retry', async () => {
    status = 503;
    await worker.deliverNext();
    expect(tx.onboardingMessage.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { attempts: 1, availableAt: expect.any(Date) },
    }));
    status = 202;
    await worker.deliverNext();
    expect(received.map((item) => item.key)).toEqual(['message-a', 'message-a']);
  });

  it('rejects loopback capture in production', async () => {
    const production = new ConfigService({
      NODE_ENV: 'production', ONBOARDING_KEY: key, ONBOARDING_PUBLIC_URL: 'https://fraudsentinel.example',
      ONBOARDING_EMAIL_FROM: 'sender@example.com', ONBOARDING_EMAIL_ENDPOINT: config.get('ONBOARDING_EMAIL_ENDPOINT'),
    });
    await expect(new OnboardingEmailWorker(production, prisma as unknown as PrismaService).deliverNext())
      .rejects.toThrow('Delivery adapter is not approved/configured.');
    expect(received).toHaveLength(0);
  });

  it('delivers a current SMS OTP to loopback without recording the code in audit', async () => {
    const crypto = new OnboardingCrypto(key);
    const message = await tx.onboardingMessage.findUniqueOrThrow();
    tx.onboardingMessage.findUniqueOrThrow.mockResolvedValue({
      ...message, purpose: 'CONTACT_VERIFICATION',
      encryptedPayload: crypto.seal('invite-a', JSON.stringify({ to: '+2348012345678', code: '123456', registrationId: 'reg-a' })),
    });
    tx.onboardingChallenge.findFirst.mockResolvedValue({ codeDigest: crypto.digest('reg-a:SMS', '123456') });
    await expect(worker.deliverNext('SMS')).resolves.toBe(true);
    expect(JSON.parse(received[0].body)).toMatchObject({ to: '+2348012345678', text: expect.stringContaining('123456') });
    expect(JSON.stringify(tx.auditLog.create.mock.calls)).not.toContain('123456');
  });

  it('retries temporary local capture failures with a stable deduplication key', async () => {
    const client = { set: jest.fn().mockRejectedValueOnce(new Error('temporary cache outage')).mockResolvedValue('OK') };
    const local = new OnboardingEmailWorker(new ConfigService({ NODE_ENV: 'test', ONBOARDING_KEY: key, APP_PUBLIC_URL: 'http://127.0.0.1:3001' }), prisma as unknown as PrismaService, { getClient: () => client } as unknown as RedisService);
    await local.deliverNext();
    expect(tx.onboardingMessage.update).toHaveBeenCalledWith(expect.objectContaining({ data: { attempts: 1, availableAt: expect.any(Date) } }));
    await local.deliverNext();
    expect(client.set.mock.calls.map(call => call[0])).toEqual(['onboarding:local-inbox:message-a', 'onboarding:local-inbox:message-a']);
    expect(tx.onboardingMessage.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ acceptedAt: expect.any(Date), encryptedPayload: null }) }));
  });

  it('renders the approval template without internal notes or authentication secrets', async () => {
    const message = await tx.onboardingMessage.findUniqueOrThrow();
    tx.onboardingMessage.findUniqueOrThrow.mockResolvedValue({ ...message, purpose: 'ACCOUNT_APPROVED', encryptedPayload: new OnboardingCrypto(key).seal('invite-a', JSON.stringify({ to: 'user@example.com', name: '<Applicant>', role: 'VIEWER', organizationName: 'Tenant A', url: 'http://127.0.0.1:3001/', note: 'PRIVATE_INTERNAL_NOTE' })) });
    await worker.deliverNext();
    const result = JSON.parse(received[0].body);
    expect(result.subject).toBe('Your FraudSentinel Account Has Been Approved');
    expect(result.text).toContain('Account Status: Active');
    expect(result.html).toContain('&lt;Applicant&gt;');
    expect(result.text).not.toContain('PRIVATE_INTERNAL_NOTE');
    expect(result.text).toContain('six-digit authenticator code');
  });
});

