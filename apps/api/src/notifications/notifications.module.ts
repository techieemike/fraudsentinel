import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { NotificationWorker } from './notification.worker';
@Module({imports:[AuthModule],controllers:[NotificationsController],providers:[NotificationsService,NotificationWorker],exports:[NotificationWorker]})
export class NotificationsModule {}
