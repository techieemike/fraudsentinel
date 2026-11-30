import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { RecoveryEmailWorker } from './recovery-email.worker';
import { OnboardingCrypto } from '../onboarding/onboarding-crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

describe('recovery email gateway', () => {
  let server: Server;
  let endpoint: string;
  const received: Array<{ key?: string; body: string }> = [];
  let status = 202;
  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = ''; req.on('data', (chunk) => body += chunk);
      req.on('end', () => { received.push({ key: req.headers['idempotency-key'] as string, body }); res.writeHead(status); res.end(); });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    endpoint = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  });
  afterAll(async () => { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });
  beforeEach(() => { received.length = 0; status = 202; });
  function setup(options: Record<string, string> = {}) {
    const config = new ConfigService({ JWT_SECRET: 'test-recovery-key', NODE_ENV: 'test', PASSWORD_RESET_EMAIL_ENDPOINT: endpoint,
      PASSWORD_RESET_EMAIL_FROM: 'security@example.invalid', ...options });
    const crypto = new OnboardingCrypto(createHash('sha256').update('fraudsentinel/recovery/v1\0test-recovery-key').digest('hex'));
    const sealed = crypto.seal('reset-id', JSON.stringify({ to: 'account@example.invalid', url: 'http://localhost:3001/reset-password#test-link' }));
    const redis = { set: jest.fn().mockResolvedValue('OK'), eval: jest.fn(), scan: jest.fn().mockResolvedValue(['0', ['recovery:mail:reset-id']]),
      get: jest.fn().mockResolvedValue(sealed), del: jest.fn() };
    const prisma = { passwordResetToken: { findFirst: jest.fn().mockResolvedValue({ expiresAt: new Date(Date.now() + 900000),
      user: { email: 'account@example.invalid', isActive: true, activationStatus: 'ACTIVE' } }) } };
    const worker = new RecoveryEmailWorker(prisma as unknown as PrismaService, { getClient: () => redis } as unknown as RedisService, config);
    return { worker, redis, prisma };
  }
  it('delivers a recovery email through the local gateway', async () => {
    const h = setup(); await h.worker.poll();
    expect(received).toHaveLength(1);
    expect(JSON.parse(received[0].body)).toMatchObject({ to: 'account@example.invalid', text: expect.stringContaining('/reset-password#') });
    expect(h.redis.del).toHaveBeenCalledWith('recovery:mail:reset-id');
  });
  it('retains failed messages and reuses the idempotency key on retry', async () => {
    const h = setup(); status = 503; await h.worker.poll();
    expect(h.redis.del).not.toHaveBeenCalled();
    status = 202; await h.worker.poll();
    expect(received.map((mail) => mail.key)).toEqual(['reset-id', 'reset-id']);
    expect(h.redis.del).toHaveBeenCalled();
  });
  it('drops consumed or expired tokens without delivery', async () => {
    const h = setup(); h.prisma.passwordResetToken.findFirst.mockResolvedValue(null);
    await h.worker.poll(); expect(received).toHaveLength(0); expect(h.redis.del).toHaveBeenCalled();
  });
  it('rejects insecure loopback gateways in production', async () => {
    const h = setup({ NODE_ENV: 'production' }); await expect(h.worker.poll()).rejects.toThrow(); expect(received).toHaveLength(0);
  });
});
