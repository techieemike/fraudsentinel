import {
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async check() {
    const [databaseResult, redisResult] = await Promise.allSettled([
      this.prisma.$queryRaw`SELECT 1`,
      this.redis.ping(),
    ]);

    const database =
      databaseResult.status === 'fulfilled' ? 'connected' : 'disconnected';

    const redis =
      redisResult.status === 'fulfilled' ? 'connected' : 'disconnected';

    const health = {
      status:
        database === 'connected' && redis === 'connected'
          ? 'ok'
          : 'error',
      service: 'fraudsentinel-api',
      database,
      redis,
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
    };

    if (health.status === 'error') {
      throw new ServiceUnavailableException(health);
    }

    return health;
  }

  /** Readiness uses the same dependency checks as health but has its own route
   * so orchestrators can distinguish liveness from traffic readiness. */
  async ready() {
    return this.check();
  }
}