import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PlatformSettingCategory, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

interface PlatformAdmin {
  id: string;
  role: Role;
  orgId: string | null;
}

interface SettingDefinition {
  key: string;
  category: PlatformSettingCategory;
  description: string;
  defaultValue: string;
}

const SETTING_DEFINITIONS: SettingDefinition[] = [
  {
    key: 'platform.name',
    category: PlatformSettingCategory.GENERAL,
    description: 'The public name of the FraudSentinel platform.',
    defaultValue: 'FraudSentinel',
  },
  {
    key: 'platform.description',
    category: PlatformSettingCategory.GENERAL,
    description: 'A short description of the platform.',
    defaultValue: 'Intelligent fraud detection and risk management.',
  },
  {
    key: 'platform.supportEmail',
    category: PlatformSettingCategory.GENERAL,
    description: 'The platform support contact email address.',
    defaultValue: '',
  },
];

@Injectable()
export class PlatformSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  private verifyPlatformAdmin(actor: PlatformAdmin): void {
    if (actor.role !== Role.SUPER_ADMIN || actor.orgId !== null) {
      throw new ForbiddenException(
        'Only the platform-level SUPER_ADMIN can manage platform settings.',
      );
    }
  }

  private validateValue(key: string, value: unknown): string {
    if (typeof value !== 'string') {
      throw new BadRequestException(
        'This platform setting requires a string value.',
      );
    }

    const normalizedValue = value.trim();

    switch (key) {
      case 'platform.name':
        if (normalizedValue.length < 2 || normalizedValue.length > 100) {
          throw new BadRequestException(
            'Platform name must contain between 2 and 100 characters.',
          );
        }

        break;

      case 'platform.description':
        if (normalizedValue.length > 500) {
          throw new BadRequestException(
            'Platform description cannot exceed 500 characters.',
          );
        }

        break;

      case 'platform.supportEmail':
        if (
          normalizedValue.length > 254 ||
          (normalizedValue !== '' &&
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedValue))
        ) {
          throw new BadRequestException(
            'Provide a valid support email address.',
          );
        }

        break;

      default:
        throw new BadRequestException(
          'This platform setting is not supported.',
        );
    }

    return normalizedValue;
  }

  /**
   * Resolve a platform setting with global fallback and org-specific override.
   * Priority 1: organization-specific setting for the requesting user's org
   * Priority 2: global setting (orgId IS NULL)
   * Priority 3: not found -> return default value from definition
   */
  async resolveSetting(
    key: string,
    userOrgId: string | null,
  ): Promise<{
    key: string;
    category: PlatformSettingCategory;
    value: string;
    description: string;
    fromOrgSpecific: boolean;
    orgId: string | null;
  }> {
    // Priority 1: Try organization-specific setting first
    if (userOrgId) {
      const orgSetting = await this.prisma.platformSetting.findFirst({
        where: { key, orgId: userOrgId },
      });
      if (orgSetting) {
        const value = typeof orgSetting.value === 'string'
          ? orgSetting.value
          : orgSetting.value ? JSON.stringify(orgSetting.value) : '';
        return {
          key: orgSetting.key,
          category: orgSetting.category,
          value,
          description: orgSetting.description ?? '',
          fromOrgSpecific: true,
          orgId: orgSetting.orgId as string | null,
        };
      }
    }

    // Priority 2: Fall back to global setting
    const globalSetting = await this.prisma.platformSetting.findFirst({
      where: { key, orgId: null },
    });
    if (globalSetting) {
      const value = typeof globalSetting.value === 'string'
        ? globalSetting.value
        : globalSetting.value ? JSON.stringify(globalSetting.value) : '';
      return {
        key: globalSetting.key,
        category: globalSetting.category,
        value,
        description: globalSetting.description ?? '',
        fromOrgSpecific: false,
        orgId: null,
      };
    }

    // Priority 3: Not found - return default from definition
    const definition = SETTING_DEFINITIONS.find((d) => d.key === key);
    if (definition) {
      return {
        key: definition.key,
        category: definition.category,
        value: definition.defaultValue,
        description: definition.description,
        fromOrgSpecific: false,
        orgId: null,
      };
    }

    throw new NotFoundException(
      `Platform setting "${key}" not found and no default defined.`,
    );
  }

  /**
   * Get a platform setting, considering org-specific override and global fallback.
   * Uses the authenticated user's orgId from JWT for tenant isolation.
   */
  async getSetting(
    key: string,
    actor: PlatformAdmin,
  ): Promise<{
    key: string;
    category: PlatformSettingCategory;
    value: string;
    description: string;
    fromOrgSpecific: boolean;
    orgId: string | null;
  }> {
    // For platform admin (SUPER_ADMIN with orgId=null): can access global or any org setting
    // For tenant admin (SUPER_ADMIN with orgId set) or regular user: can only access their own org
    // The resolveSetting method handles the priority logic using user's orgId

    return this.resolveSetting(key, actor.orgId);
  }

  async findAll(actor: PlatformAdmin) {
    this.verifyPlatformAdmin(actor);

    const persistedSettings = await this.prisma.platformSetting.findMany({
      where: {
        category: PlatformSettingCategory.GENERAL,
        key: {
          in: SETTING_DEFINITIONS.map((setting) => setting.key),
        },
        // Platform admins see only global settings when calling findAll
        orgId: null,
      },
      orderBy: {
        key: 'asc',
      },
    });

    const persistedByKey = new Map(
      persistedSettings.map((setting) => [setting.key, setting]),
    );

    return SETTING_DEFINITIONS.map((definition) => {
      const persisted = persistedByKey.get(definition.key);

      const value = persisted
        ? typeof persisted.value === 'string'
          ? persisted.value
          : persisted.value
            ? JSON.stringify(persisted.value)
            : ''
        : definition.defaultValue;

      return {
        key: definition.key,
        category: definition.category,
        description: definition.description,
        value,
        updatedAt: persisted?.updatedAt ?? null,
        orgId: persisted?.orgId ?? null,
      };
    });
  }

  /** Update a global setting as a platform administrator. */
  async update(
    key: string,
    value: unknown,
    actor: PlatformAdmin,
    ipAddress?: string,
  ) {
    this.verifyPlatformAdmin(actor);

    const definition = SETTING_DEFINITIONS.find(
      (setting) => setting.key === key,
    );

    if (!definition) {
      throw new BadRequestException(
        'This platform setting is not supported.',
      );
    }

    const normalizedValue = this.validateValue(key, value);

    return this.prisma.$transaction(async (tx) => {
      const scope = { key, orgId: null };
      const existing = await tx.platformSetting.findFirst({
        where: scope,
      });

      const previousValue = existing?.value ?? definition.defaultValue;
      const data = {
        value: normalizedValue,
        description: definition.description,
        category: definition.category,
      };
      const updated = existing
        ? await tx.platformSetting.update({
            where: { id: existing.id, ...scope },
            data,
          })
        : await tx.platformSetting.create({ data: { ...data, ...scope } });

      await tx.auditLog.create({
        data: {
          orgId: scope.orgId,
          userId: actor.id,
          action: 'PLATFORM_SETTING_UPDATED',
          entity: 'PlatformSetting',
          entityId: updated.id,
          ipAddress: ipAddress ?? null,
          metadata: {
            key,
            before: previousValue as Prisma.InputJsonValue,
            after: normalizedValue,
          },
        },
      });

      const value = typeof updated.value === 'string'
        ? updated.value
        : updated.value
          ? JSON.stringify(updated.value)
          : '';

      return {
        key: updated.key,
        category: updated.category,
        value,
        updatedAt: updated.updatedAt,
        orgId: updated.orgId as string | null,
      };
    });
  }
}
