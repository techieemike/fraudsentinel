import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import * as Joi from 'joi';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuditLogsModule } from './audit-logs/audit-logs.module';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';
import { PlatformSettingsModule } from './platform-settings/platform-settings.module';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { TenantsModule } from './tenants/tenants.module';
import { TransactionsModule } from './transactions/transactions.module';
import { EscalationsModule } from './escalations/escalations.module';
import { InvestigationNotesModule } from './investigation-notes/investigation-notes.module';
import { UsersModule } from './users/users.module';
import { MerchantsModule } from './merchants/merchants.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ModelsModule } from './models/models.module';
import { RulesModule } from './rules/rules.module';
import { ReportsModule } from './reports/reports.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [...(process.env.NODE_ENV === 'production' ? [] : [join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'FraudSentinel', 'security.env')]), 'apps/api/.env', '.env'],
      validationSchema: Joi.object({
        NODE_ENV: Joi.string()
          .valid('development', 'production', 'test')
          .default('development'),
        PORT: Joi.number().port().default(3000),
        API_PREFIX: Joi.string().default('api/v1'),
        CORS_ORIGIN: Joi.string().default('http://localhost:3001'),
        DATABASE_URL: Joi.string().uri().required(),
        REDIS_URL: Joi.string().uri().required(),
        JWT_SECRET: Joi.string().min(64).required(),
        MFA_ENCRYPTION_KEY: Joi.string().hex().length(64).required(),
        ONBOARDING_KEY: Joi.string().hex().length(64).required(),
        APP_PUBLIC_URL: Joi.when('NODE_ENV', { is: 'production', then: Joi.string().uri({ scheme: ['https'] }).required(), otherwise: Joi.string().uri().optional() }),
      }).unknown(true),
    }),
    PrismaModule,
    RedisModule,
    AuthModule,
    HealthModule,
    TenantsModule,
    TransactionsModule,
    EscalationsModule,
    InvestigationNotesModule,
    UsersModule,
    MerchantsModule,
    NotificationsModule,
    ModelsModule,
    RulesModule,
    ReportsModule,
    PlatformSettingsModule,
    AuditLogsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
