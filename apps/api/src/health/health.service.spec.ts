import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { HealthService } from './health.service';

describe('HealthService', () => {
  let service: HealthService;

  const prismaMock = {
    $queryRaw: jest.fn(),
  };

  const redisMock = {
    ping: jest.fn(),
  };

  beforeEach(async () => {
    prismaMock.$queryRaw.mockReset();
    redisMock.ping.mockReset();

    prismaMock.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    redisMock.ping.mockResolvedValue('PONG');

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HealthService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: RedisService, useValue: redisMock },
      ],
    }).compile();

    service = module.get<HealthService>(HealthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should report healthy when PostgreSQL and Redis are connected', async () => {
    await expect(service.check()).resolves.toMatchObject({
      status: 'ok',
      service: 'fraudsentinel-api',
      database: 'connected',
      redis: 'connected',
    });
  });

  it('should report service unavailable when PostgreSQL is disconnected', async () => {
    prismaMock.$queryRaw.mockRejectedValueOnce(
      new Error('Database connection failed'),
    );

    await expect(service.check()).rejects.toThrow('Service Unavailable');
  });

  it('should report service unavailable when Redis is disconnected', async () => {
    redisMock.ping.mockRejectedValueOnce(
      new Error('Redis connection failed'),
    );

    await expect(service.check()).rejects.toThrow('Service Unavailable');
  });

  it('should use the same dependency checks for readiness', async () => {
    await expect(service.ready()).resolves.toMatchObject({
      status: 'ok',
      database: 'connected',
      redis: 'connected',
    });

    redisMock.ping.mockRejectedValueOnce(new Error('Redis connection failed'));
    await expect(service.ready()).rejects.toThrow('Service Unavailable');
  });
});