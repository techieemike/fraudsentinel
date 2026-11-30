import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

describe('HealthController', () => {
  let controller: HealthController;

  const prismaMock = {
    $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
  };

  const redisMock = {
    ping: jest.fn().mockResolvedValue('PONG'),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        HealthService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: RedisService, useValue: redisMock },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should return healthy status when PostgreSQL and Redis are connected', async () => {
    await expect(controller.check()).resolves.toMatchObject({
      status: 'ok',
      service: 'fraudsentinel-api',
      database: 'connected',
      redis: 'connected',
    });
  });

  it('should expose a separate readiness route', async () => {
    await expect(controller.ready()).resolves.toMatchObject({
      status: 'ok',
      service: 'fraudsentinel-api',
      database: 'connected',
      redis: 'connected',
    });
  });
});