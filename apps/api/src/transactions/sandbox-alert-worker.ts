import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationChannel } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const EVENT = 'fraud.high-risk.v1';
const CHANNELS = [NotificationChannel.EMAIL, NotificationChannel.SLACK, NotificationChannel.WHATSAPP];
const MAX_ATTEMPTS = 5;

@Injectable()
export class SandboxAlertWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SandboxAlertWorker.name);
  private timer?: ReturnType<typeof setTimeout>;
  private run?: Promise<void>;
  private stopping = false;

  constructor(private readonly config: ConfigService, private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (this.config.get('SANDBOX_ALERTS_ENABLED') === 'true') this.schedule(0);
  }

  async onModuleDestroy() {
    this.stopping = true;
    clearTimeout(this.timer);
    await this.run;
  }

  private schedule(delay: number) {
    this.timer = setTimeout(() => {
      this.run = this.deliverNext()
        .then(() => undefined)
        .catch(() => this.logger.warn('Sandbox alert polling failed.'))
        .finally(() => { if (!this.stopping) this.schedule(1000); });
    }, delay);
  }

  async deliverNext(): Promise<boolean> {
    const candidate = await this.prisma.alertOutbox.findFirst({
      where: { eventType: EVENT, status: 'PENDING', availableAt: { lte: new Date() } },
      orderBy: [{ availableAt: 'asc' }, { id: 'asc' }],
    });
    if (!candidate) return false;

    const scope = { id: candidate.id, orgId: candidate.orgId, status: 'PENDING' as const, attempts: candidate.attempts };
    const attempts = candidate.attempts + 1;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.alertOutbox.updateMany({
          where: scope,
          data: { status: 'COMPLETED', attempts, processedAt: new Date(), lastError: null },
        });
        if (!claimed.count) return false;
        const transaction = await tx.transaction.findFirstOrThrow({
          where: { id: candidate.aggregateId, orgId: candidate.orgId },
          select: { transactionRef: true, riskScore: true, riskLevel: true },
        });
        await tx.notificationLog.createMany({
          data: CHANNELS.map((channel) => ({
            orgId: candidate.orgId, transactionRef: transaction.transactionRef, channel,
            riskScore: transaction.riskScore, riskLevel: transaction.riskLevel,
            status: 'SENT', sentAt: new Date(),
            messageContent: 'Sandbox capture only. No external recipient was contacted.',
          })),
        });
        return true;
      });
    } catch {
      await this.prisma.alertOutbox.updateMany({
        where: scope,
        data: {
          status: attempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING',
          attempts, availableAt: new Date(Date.now() + 1000 * 2 ** attempts),
          lastError: 'Sandbox notification capture failed.',
        },
      });
      return false;
    }
  }
}
