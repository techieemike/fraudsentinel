import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { RedisModule } from '../redis/redis.module';
import { InvitationService } from './invitation.service';
import { OnboardingController } from './onboarding.controller';
import { OnboardingEmailWorker } from './onboarding-email.worker';
import { ContactVerificationService } from './contact-verification.service';
import { ApplicationService } from './application.service';

@Module({
  imports: [ConfigModule, AuthModule, RedisModule],
  controllers: [OnboardingController],
  providers: [InvitationService, OnboardingEmailWorker, ContactVerificationService, ApplicationService],
  exports: [InvitationService],
})
export class OnboardingModule {}
