import {
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  PlatformSettingCategory,
  Role,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PlatformSettingsService } from './platform-settings.service';

describe('PlatformSettingsService', () => {
  let service: PlatformSettingsService;

  const platformAdmin = {
    id: 'platform-admin-id',
    role: Role.SUPER_ADMIN,
    orgId: null,
  };

  const tenantAdmin = {
    ...platformAdmin,
    orgId: 'tenant-org-id',
  };

  const analyst = {
    ...platformAdmin,
    role: Role.ANALYST,
  };

  const txMock = {
    platformSetting: {
      update: jest.fn(),
      create: jest.fn(),
      findFirst: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
  };

  const prismaMock = {
    $transaction: jest.fn(),
    platformSetting: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
  };

  const mockTransaction = () => {
    prismaMock.$transaction.mockImplementation(
      async (
        callback: (tx: typeof txMock) => Promise<unknown>,
      ) => callback(txMock),
    );
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    mockTransaction();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PlatformSettingsService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    service = module.get<PlatformSettingsService>(
      PlatformSettingsService,
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('findAll', () => {
    it('should return default settings when none are persisted', async () => {
      prismaMock.platformSetting.findMany.mockResolvedValue([]);

      const result = await service.findAll(platformAdmin);

      expect(result).toHaveLength(3);
      expect(result).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            key: 'platform.name',
            category: PlatformSettingCategory.GENERAL,
            value: 'FraudSentinel',
            updatedAt: null,
            orgId: null,
          }),
          expect.objectContaining({
            key: 'platform.description',
            value:
              'Intelligent fraud detection and risk management.',
            orgId: null,
          }),
          expect.objectContaining({
            key: 'platform.supportEmail',
            value: '',
            orgId: null,
          }),
        ]),
      );

      expect(
        prismaMock.platformSetting.findMany,
      ).toHaveBeenCalledTimes(1);
    });

    it('should return persisted values instead of defaults', async () => {
      const updatedAt = new Date('2026-11-11T10:00:00.000Z');

      prismaMock.platformSetting.findMany.mockResolvedValue([
        {
          key: 'platform.name',
          value: 'FraudSentinel Enterprise',
          orgId: null,
          updatedAt,
        },
      ]);

      const result = await service.findAll(platformAdmin);

      expect(result).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            key: 'platform.name',
            value: 'FraudSentinel Enterprise',
            updatedAt,
            orgId: null,
          }),
        ]),
      );
    });

    it('should reject a user without the SUPER_ADMIN role', async () => {
      await expect(service.findAll(analyst)).rejects.toThrow(
        ForbiddenException,
      );

      expect(
        prismaMock.platformSetting.findMany,
      ).not.toHaveBeenCalled();
    });

    it('should reject a tenant-bound SUPER_ADMIN', async () => {
      await expect(service.findAll(tenantAdmin)).rejects.toThrow(
        ForbiddenException,
      );

      expect(
        prismaMock.platformSetting.findMany,
      ).not.toHaveBeenCalled();
    });
  });

  describe('resolveSetting', () => {
    it('resolves same-key overrides only for their respective tenants', async () => {
      const settings = [
        { orgId: 'tenant-a', value: 'Tenant A' },
        { orgId: 'tenant-b', value: 'Tenant B' },
        { orgId: null, value: 'Global' },
      ];
      prismaMock.platformSetting.findFirst.mockImplementation(({ where }) =>
        settings.find((setting) => setting.orgId === where.orgId) ?? null,
      );

      for (const setting of settings) {
        await expect(
          service.resolveSetting('platform.name', setting.orgId),
        ).resolves.toMatchObject({
          ...setting,
          fromOrgSpecific: setting.orgId !== null,
        });
      }

      await expect(
        service.resolveSetting('platform.name', 'tenant-without-override'),
      ).resolves.toMatchObject({ orgId: null, value: 'Global' });
    });

    it('should return org-specific setting when orgId is set and setting exists', async () => {
      const orgSetting = {
        id: 'ps-000001',
        key: 'platform.name',
        orgId: 'tenant-org-id',
        category: PlatformSettingCategory.GENERAL,
        value: 'FraudSentinel Custom',
        description: 'Custom platform name',
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      prismaMock.platformSetting.findFirst.mockResolvedValue(orgSetting);

      const result = await service.resolveSetting('platform.name', 'tenant-org-id');

      expect(result).toEqual(
        expect.objectContaining({
          key: 'platform.name',
          value: 'FraudSentinel Custom',
          fromOrgSpecific: true,
          orgId: 'tenant-org-id',
        }),
      );
    });

    it('should fall back to global setting when org-specific does not exist', async () => {
      const globalSetting = {
        id: 'ps-000002',
        key: 'platform.name',
        orgId: null,
        category: PlatformSettingCategory.GENERAL,
        value: 'FraudSentinel',
        description: 'Default platform name',
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      // Mock findFirst to return null for org-specific query, then global setting for global query
      prismaMock.platformSetting.findFirst.mockImplementation((query) => {
        const where = query.where;
        if (where.orgId === 'tenant-org-id') {
          return null; // No org-specific setting exists
        }
        if (where.orgId === null) {
          return globalSetting; // Global setting
        }
        return null;
      });

      const result = await service.resolveSetting('platform.name', 'tenant-org-id');

      expect(result).toEqual(
        expect.objectContaining({
          key: 'platform.name',
          value: 'FraudSentinel',
          fromOrgSpecific: false,
          orgId: null,
        }),
      );
    });

    it('should return default from definition when setting not found', async () => {
      prismaMock.platformSetting.findFirst.mockResolvedValue(null);

      const result = await service.resolveSetting('platform.name', 'tenant-org-id');

      expect(result).toEqual(
        expect.objectContaining({
          key: 'platform.name',
          value: 'FraudSentinel',
          fromOrgSpecific: false,
          orgId: null,
        }),
      );
    });

    it('should return global setting when orgId is null', async () => {
      const globalSetting = {
        id: 'ps-000003',
        key: 'platform.name',
        orgId: null,
        category: PlatformSettingCategory.GENERAL,
        value: 'FraudSentinel',
        description: 'Default platform name',
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      prismaMock.platformSetting.findFirst.mockResolvedValue(globalSetting);

      const result = await service.resolveSetting('platform.name', null);

      expect(result).toEqual(
        expect.objectContaining({
          key: 'platform.name',
          value: 'FraudSentinel',
          fromOrgSpecific: false,
          orgId: null,
        }),
      );
    });
  });

  describe('getSetting', () => {
    it('should resolve setting with org-specific override for tenant admin', async () => {
      const orgSetting = {
        id: 'ps-000001',
        key: 'platform.name',
        orgId: 'tenant-org-id',
        category: PlatformSettingCategory.GENERAL,
        value: 'FraudSentinel Custom',
        description: 'Custom platform name',
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      prismaMock.platformSetting.findFirst.mockResolvedValue(orgSetting);

      const result = await service.getSetting('platform.name', tenantAdmin);

      expect(result).toEqual(
        expect.objectContaining({
          key: 'platform.name',
          value: 'FraudSentinel Custom',
          fromOrgSpecific: true,
          orgId: 'tenant-org-id',
        }),
      );
    });

    it('should resolve global setting for platform admin', async () => {
      const globalSetting = {
        id: 'ps-000003',
        key: 'platform.name',
        orgId: null,
        category: PlatformSettingCategory.GENERAL,
        value: 'FraudSentinel',
        description: 'Default platform name',
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      prismaMock.platformSetting.findFirst.mockResolvedValue(globalSetting);

      const result = await service.getSetting('platform.name', platformAdmin);

      expect(result).toEqual(
        expect.objectContaining({
          key: 'platform.name',
          value: 'FraudSentinel',
          fromOrgSpecific: false,
          orgId: null,
        }),
      );
    });
  });

  describe('update', () => {
    it('should update a setting and record its audit event', async () => {
      const updatedAt = new Date('2026-11-11T10:00:00.000Z');

      txMock.platformSetting.findFirst.mockResolvedValue({
        id: 'ps-000001',
        value: 'FraudSentinel',
      });

      txMock.platformSetting.update.mockResolvedValue({
        id: 'ps-000001',
        key: 'platform.name',
        orgId: null,
        category: PlatformSettingCategory.GENERAL,
        value: 'FraudSentinel Enterprise',
        updatedAt,
      });

      txMock.auditLog.create.mockResolvedValue({});

      const result = await service.update(
        'platform.name',
        'FraudSentinel Enterprise',
        platformAdmin,
        '127.0.0.1',
      );

      expect(result).toEqual({
        key: 'platform.name',
        category: PlatformSettingCategory.GENERAL,
        value: 'FraudSentinel Enterprise',
        updatedAt,
        orgId: null,
      });

      expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);

      expect(txMock.platformSetting.findFirst).toHaveBeenCalledWith({
        where: { key: 'platform.name', orgId: null },
      });
      expect(txMock.platformSetting.update).toHaveBeenCalledWith({
        where: { id: 'ps-000001', key: 'platform.name', orgId: null },
        data: {
          value: 'FraudSentinel Enterprise',
          description:
            'The public name of the FraudSentinel platform.',
          category: PlatformSettingCategory.GENERAL,
        },
      });
      expect(txMock.platformSetting.create).not.toHaveBeenCalled();

      expect(txMock.auditLog.create).toHaveBeenCalledWith({
        data: {
          orgId: null,
          userId: platformAdmin.id,
          action: 'PLATFORM_SETTING_UPDATED',
          entity: 'PlatformSetting',
          entityId: 'ps-000001',
          ipAddress: '127.0.0.1',
          metadata: {
            key: 'platform.name',
            before: 'FraudSentinel',
            after: 'FraudSentinel Enterprise',
          },
        },
      });
    });

    it('creates a global setting when the key exists only as tenant overrides', async () => {
      const tenantOverrides = [
        { id: 'setting-a', orgId: 'tenant-a', value: 'Tenant A' },
        { id: 'setting-b', orgId: 'tenant-b', value: 'Tenant B' },
      ];
      txMock.platformSetting.findFirst.mockImplementation(({ where }) =>
        tenantOverrides.find(
          (setting) => where.orgId === undefined || setting.orgId === where.orgId,
        ) ?? null,
      );

      txMock.platformSetting.create.mockResolvedValue({
        id: 'ps-000001',
        key: 'platform.name',
        orgId: null,
        category: PlatformSettingCategory.GENERAL,
        value: 'FraudSentinel Payments',
        updatedAt: new Date(),
      });

      txMock.auditLog.create.mockResolvedValue({});

      await service.update(
        'platform.name',
        'FraudSentinel Payments',
        platformAdmin,
      );

      expect(txMock.platformSetting.findFirst).toHaveBeenCalledWith({
        where: { key: 'platform.name', orgId: null },
      });
      expect(txMock.platformSetting.update).not.toHaveBeenCalled();
      expect(txMock.platformSetting.create).toHaveBeenCalledWith({
        data: {
          key: 'platform.name',
          orgId: null,
          category: PlatformSettingCategory.GENERAL,
          description: 'The public name of the FraudSentinel platform.',
          value: 'FraudSentinel Payments',
        },
      });
      expect(txMock.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orgId: null,
            entityId: 'ps-000001',
            metadata: {
              key: 'platform.name',
              before: 'FraudSentinel',
              after: 'FraudSentinel Payments',
            },
          }),
        }),
      );
    });

    it('should reject a user without the SUPER_ADMIN role', async () => {
      await expect(
        service.update(
          'platform.name',
          'New Platform Name',
          analyst,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should reject a tenant-bound SUPER_ADMIN for global settings', async () => {
      await expect(
        service.update(
          'platform.name',
          'New Platform Name',
          tenantAdmin,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should reject unsupported setting keys', async () => {
      await expect(
        service.update(
          'security.jwtSecret',
          'some-secret',
          platformAdmin,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should reject non-string setting values', async () => {
      await expect(
        service.update(
          'platform.name',
          123,
          platformAdmin,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should reject platform names shorter than two characters', async () => {
      await expect(
        service.update(
          'platform.name',
          'A',
          platformAdmin,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should reject descriptions longer than 500 characters', async () => {
      await expect(
        service.update(
          'platform.description',
          'A'.repeat(501),
          platformAdmin,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should reject an invalid support email address', async () => {
      await expect(
        service.update(
          'platform.supportEmail',
          'not-an-email',
          platformAdmin,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should allow an empty support email address', async () => {
      txMock.platformSetting.findFirst.mockResolvedValue(null);

      txMock.platformSetting.create.mockResolvedValue({
        id: 'ps-000001',
        key: 'platform.supportEmail',
        orgId: null,
        category: PlatformSettingCategory.GENERAL,
        value: '',
        updatedAt: new Date(),
      });

      txMock.auditLog.create.mockResolvedValue({});

      await expect(
        service.update(
          'platform.supportEmail',
          '',
          platformAdmin,
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          key: 'platform.supportEmail',
          value: '',
        }),
      );
    });

    it('should reject an update when audit recording fails', async () => {
      txMock.platformSetting.findFirst.mockResolvedValue({
        id: 'ps-000001',
        value: 'FraudSentinel',
      });

      txMock.platformSetting.update.mockResolvedValue({
        id: 'ps-000001',
        key: 'platform.name',
        orgId: null,
        category: PlatformSettingCategory.GENERAL,
        value: 'New Platform Name',
        updatedAt: new Date(),
      });

      txMock.auditLog.create.mockRejectedValue(
        new Error('Audit database failure'),
      );

      await expect(
        service.update(
          'platform.name',
          'New Platform Name',
          platformAdmin,
        ),
      ).rejects.toThrow('Audit database failure');

      expect(txMock.platformSetting.update).toHaveBeenCalledTimes(1);
      expect(txMock.auditLog.create).toHaveBeenCalledTimes(1);
    });
  });
});
