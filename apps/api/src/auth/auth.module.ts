import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth/jwt-auth.guard';
import { PermissionsGuard } from './permissions/permissions.guard';
import { RolesGuard } from './roles/roles.guard';
import { JwtStrategy } from './jwt.strategy/jwt.strategy';
import { RedisModule } from '../redis/redis.module';
import { PasswordRecoveryService } from './password-recovery.service';
import { PasswordRecoveryController } from './password-recovery.controller';
import { RecoveryEmailWorker } from './recovery-email.worker';
import { PhoneVerificationService } from './phone-verification.service';
import { PhoneVerificationController } from './phone-verification.controller';
import { MfaService } from './mfa.service';
import { MfaController } from './mfa.controller';
import { MfaRecoveryService } from './mfa-recovery.service';

@Module({
  imports: [
    ConfigModule,
    RedisModule,
    PassportModule.register({
      defaultStrategy: 'jwt',
    }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.getOrThrow<string>('JWT_SECRET'),
        signOptions: {
          expiresIn: '15m',
        },
      }),
    }),
  ],
  controllers: [AuthController, PasswordRecoveryController, PhoneVerificationController, MfaController],
  providers: [
    AuthService,
    MfaService,
    MfaRecoveryService,
    PasswordRecoveryService,
    PhoneVerificationService,
    RecoveryEmailWorker,
    JwtStrategy,
    JwtAuthGuard,
    RolesGuard,
    PermissionsGuard,
  ],
  exports: [
    MfaService,
    AuthService,
    JwtModule,
    PassportModule,
    JwtAuthGuard,
    RolesGuard,
    PermissionsGuard,
  ],
})
export class AuthModule {}
