import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { IsNumber } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import {
  classifyFraudRisk,
  DEFAULT_RISK_THRESHOLDS,
  RiskThresholds,
} from './fraud-risk-classification';

const KEY = 'fraud.riskThresholds';

export class RiskThresholdsDto {
  @IsNumber()
  medium!: number;

  @IsNumber()
  high!: number;

  @IsNumber()
  critical!: number;
}

@Injectable()
export class RiskThresholdsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(orgId: string): Promise<RiskThresholds> {
    const setting = await this.prisma.platformSetting.findFirst({
      where: { key: KEY, orgId },
      select: { value: true },
    });

    if (!setting) {
      return DEFAULT_RISK_THRESHOLDS;
    }

    const value = setting.value;

    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      typeof value.medium !== 'number' ||
      typeof value.high !== 'number'
    ) {
      throw new Error('Invalid stored tenant fraud thresholds.');
    }

    const medium = value.medium;
    const high = value.high;

    // Preserve existing tenant policies that predate CRITICAL.
    if (value.critical === undefined && high >= 90) {
      if (
        !Number.isFinite(medium) ||
        !Number.isFinite(high) ||
        medium <= 0 ||
        high <= medium ||
        high > 100
      ) {
        throw new Error('Invalid stored tenant fraud thresholds.');
      }

      return { medium, high };
    }

    const thresholds = {
      medium,
      high,
      critical:
        typeof value.critical === 'number'
          ? value.critical
          : DEFAULT_RISK_THRESHOLDS.critical,
    };

    classifyFraudRisk(0, thresholds);

    return thresholds;
  }

  async update(
    value: RiskThresholdsDto,
    actor: {
      id: string;
      role: Role;
      orgId: string | null;
    },
  ) {
    const { orgId } = actor;

    if (actor.role !== Role.ADMIN || !orgId) {
      throw new ForbiddenException(
        'Only tenant administrators can update fraud risk thresholds.',
      );
    }

    if (typeof value.critical !== 'number') {
      throw new BadRequestException(
        'A CRITICAL threshold is required.',
      );
    }

    try {
      classifyFraudRisk(0, value);
    } catch {
      throw new BadRequestException(
        'Thresholds must satisfy 0 < medium < high < critical <= 100.',
      );
    }

    const thresholds = {
      medium: value.medium,
      high: value.high,
      critical: value.critical,
    };

    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT "id"
          FROM "Organization"
          WHERE "id" = ${orgId}
          FOR UPDATE
        `;

        const scope = { key: KEY, orgId };

        const existing = await tx.platformSetting.findFirst({
          where: scope,
        });

        const setting = existing
          ? await tx.platformSetting.update({
              where: { id: existing.id, ...scope },
              data: { value: thresholds },
            })
          : await tx.platformSetting.create({
              data: {
                ...scope,
                category: 'SYSTEM',
                value: thresholds,
              },
            });

        await tx.auditLog.create({
          data: {
            orgId,
            userId: actor.id,
            entity: 'PlatformSetting',
            entityId: setting.id,
            action: 'FRAUD_THRESHOLDS_UPDATED',
            metadata: {
              before: existing?.value ?? DEFAULT_RISK_THRESHOLDS,
              after: thresholds,
            },
          },
        });

        return thresholds;
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }
}