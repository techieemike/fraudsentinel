
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TenantsService } from './tenants.service';
import { InvitationService } from '../onboarding/invitation.service';

describe('TenantsService', () => {
  let service: TenantsService;
  const queuedInvitation = { id: 'invitation-id', expiresAt: new Date() };
  const invitations = { issueInitial: jest.fn().mockResolvedValue(queuedInvitation) };

  const platformAdmin = {
    id: 'platform-admin-id',
    role: Role.SUPER_ADMIN,
    orgId: null,
  };

  const tenantAdmin = {
    ...platformAdmin,
    orgId: 'existing-tenant-id',
  };

  const analyst = {
    ...platformAdmin,
    role: Role.ANALYST,
  };

  const tenantDto = {
    name: 'Acme Payments',
    slug: 'acme-payments',
    adminName: 'Acme Administrator',
    adminEmail: 'admin@acme.example',
    organizationEmail: 'contact@acme.example',
    organizationPhone: '+2348012345678',
    adminPhone: '+2348023456789',
  };

  const createdTenant = {
    id: 'tenant-id',
    name: tenantDto.name,
    slug: tenantDto.slug,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const txMock = {
    user: {
      create: jest.fn(),
    },
    organization: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
  };

  const prismaMock = {
    $transaction: jest.fn(),
    organization: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
  };

  const mockTransaction = () => {
    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof txMock) => Promise<unknown>) =>
        callback(txMock),
    );
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockTransaction();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TenantsService,
        { provide: InvitationService, useValue: invitations },
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    service = module.get<TenantsService>(TenantsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    const createdAdministrator = {
      id: 'initial-admin-id',
      name: tenantDto.adminName,
      email: tenantDto.adminEmail,
      role: Role.ADMIN,
    };

    it('should create an organisation and initial ADMIN atomically', async () => {
      txMock.organization.create.mockResolvedValue(createdTenant);
      txMock.user.create.mockResolvedValue(createdAdministrator);
      txMock.auditLog.create.mockResolvedValue({});

      await expect(
        service.create(tenantDto, platformAdmin, '127.0.0.1'),
      ).resolves.toEqual({
        ...createdTenant, invitation: { ...queuedInvitation, deliveryStatus: 'QUEUED' },
      });
      expect(invitations.issueInitial).toHaveBeenCalledWith(txMock, platformAdmin, {
        id: createdAdministrator.id, orgId: createdTenant.id, email: createdAdministrator.email,
      });

      expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);

      expect(txMock.organization.create).toHaveBeenCalledWith({
        data: {
          name: tenantDto.name,
          slug: tenantDto.slug,
          email: tenantDto.organizationEmail,
          phone: tenantDto.organizationPhone,
        },
        select: {
          id: true,
          name: true,
          slug: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      expect(txMock.user.create).toHaveBeenCalledWith({
        data: {
          orgId: createdTenant.id,
          name: tenantDto.adminName,
          email: tenantDto.adminEmail,
          password: expect.any(String),
          phone: tenantDto.adminPhone,
          role: Role.ADMIN,
          activationStatus: 'PENDING_ACTIVATION',
          isActive: false,
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
        },
      });

      const userCreation = txMock.user.create.mock.calls[0][0];

      expect(userCreation.data.password).toMatch(
        /^\$argon2/,
      );

      expect(txMock.auditLog.create).toHaveBeenCalledTimes(2);

      expect(txMock.auditLog.create).toHaveBeenCalledWith({
        data: {
          orgId: createdTenant.id,
          userId: platformAdmin.id,
          action: 'ORGANIZATION_CREATED',
          entity: 'Organization',
          entityId: createdTenant.id,
          metadata: {
            name: createdTenant.name,
            slug: createdTenant.slug,
          },
          ipAddress: '127.0.0.1',
        },
      });

      expect(txMock.auditLog.create).toHaveBeenCalledWith({
        data: {
          orgId: createdTenant.id,
          userId: platformAdmin.id,
          action: 'TENANT_ADMIN_PROVISIONED',
          entity: 'User',
          entityId: createdAdministrator.id,
          metadata: {
            email: createdAdministrator.email,
            role: Role.ADMIN,
            activationStatus: 'PENDING_ACTIVATION',
          },
          ipAddress: '127.0.0.1',
        },
      });
    });

    it('should reject a user without the SUPER_ADMIN role', async () => {
      await expect(
        service.create(tenantDto, analyst),
      ).rejects.toThrow(ForbiddenException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should reject a tenant-bound SUPER_ADMIN', async () => {
      await expect(
        service.create(tenantDto, tenantAdmin),
      ).rejects.toThrow(ForbiddenException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should reject duplicate organisation slugs', async () => {
      const prismaError = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed',
        {
          code: 'P2002',
          clientVersion: '6.19.3',
          meta: { target: ['slug'] },
        },
      );

      txMock.organization.create.mockRejectedValue(prismaError);

      await expect(
        service.create(tenantDto, platformAdmin),
      ).rejects.toThrow(ConflictException);
    });

    it('should reject duplicate administrator emails', async () => {
      const prismaError = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed',
        {
          code: 'P2002',
          clientVersion: '6.19.3',
          meta: { target: ['email'] },
        },
      );

      txMock.organization.create.mockResolvedValue(createdTenant);
      txMock.user.create.mockRejectedValue(prismaError);

      await expect(
        service.create(tenantDto, platformAdmin),
      ).rejects.toThrow(
        'An account with this administrator email already exists.',
      );
    });

    it('should propagate unexpected database errors', async () => {
      txMock.organization.create.mockRejectedValue(
        new Error('Database connection failed'),
      );

      await expect(
        service.create(tenantDto, platformAdmin),
      ).rejects.toThrow('Database connection failed');
    });
  });
  describe('findAll', () => {
    it('should return organisations with usage counts', async () => {
      const organizations = [
        {
          ...createdTenant,
          _count: {
            users: 3,
            merchants: 2,
            transactions: 100,
          },
        },
      ];

      prismaMock.organization.findMany.mockResolvedValue(organizations);

      await expect(
        service.findAll(platformAdmin),
      ).resolves.toEqual(organizations);

      expect(prismaMock.organization.findMany).toHaveBeenCalledWith({
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          slug: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          _count: {
            select: {
              users: true,
              merchants: true,
              transactions: true,
            },
          },
        },
      });
    });

    it('should reject a non-platform administrator', async () => {
      await expect(
        service.findAll(tenantAdmin),
      ).rejects.toThrow(ForbiddenException);

      expect(prismaMock.organization.findMany).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('should return organisation details and usage counts', async () => {
      const organization = {
        ...createdTenant,
        _count: {
          users: 5,
          merchants: 3,
          transactions: 250,
        },
      };

      prismaMock.organization.findUnique.mockResolvedValue(organization);

      await expect(
        service.findOne(createdTenant.id, platformAdmin),
      ).resolves.toEqual(organization);

      expect(prismaMock.organization.findUnique).toHaveBeenCalledWith({
        where: { id: createdTenant.id },
        select: {
          id: true,
          name: true,
          slug: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          _count: {
            select: {
              users: true,
              merchants: true,
              transactions: true,
            },
          },
        },
      });
    });

    it('should reject an organisation that does not exist', async () => {
      prismaMock.organization.findUnique.mockResolvedValue(null);

      await expect(
        service.findOne('missing-id', platformAdmin),
      ).rejects.toThrow(NotFoundException);
    });

    it('should reject a non-platform administrator', async () => {
      await expect(
        service.findOne(createdTenant.id, tenantAdmin),
      ).rejects.toThrow(ForbiddenException);

      expect(prismaMock.organization.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('should update an organisation and record an audit event', async () => {
      const updatedTenant = {
        ...createdTenant,
        name: 'Acme Financial Services',
      };

      txMock.organization.findUnique.mockResolvedValue({
        id: createdTenant.id,
        name: createdTenant.name,
        slug: createdTenant.slug,
      });

      txMock.organization.update.mockResolvedValue(updatedTenant);
      txMock.auditLog.create.mockResolvedValue({});

      await expect(
        service.update(
          createdTenant.id,
          { name: 'Acme Financial Services' },
          platformAdmin,
          '127.0.0.1',
        ),
      ).resolves.toEqual(updatedTenant);

      expect(txMock.organization.update).toHaveBeenCalledWith({
        where: { id: createdTenant.id },
        data: {
          name: 'Acme Financial Services',
        },
        select: {
          id: true,
          name: true,
          slug: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      expect(txMock.auditLog.create).toHaveBeenCalledWith({
        data: {
          orgId: createdTenant.id,
          userId: platformAdmin.id,
          action: 'ORGANIZATION_UPDATED',
          entity: 'Organization',
          entityId: createdTenant.id,
          metadata: {
            before: {
              name: createdTenant.name,
              slug: createdTenant.slug,
            },
            after: {
              name: updatedTenant.name,
              slug: updatedTenant.slug,
            },
          },
          ipAddress: '127.0.0.1',
        },
      });
    });

    it('should reject an update with no supplied fields', async () => {
      await expect(
        service.update(createdTenant.id, {}, platformAdmin),
      ).rejects.toThrow(BadRequestException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should reject an organisation that does not exist', async () => {
      txMock.organization.findUnique.mockResolvedValue(null);

      await expect(
        service.update(
          'missing-id',
          { name: 'New Name' },
          platformAdmin,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('should reject duplicate organisation slugs', async () => {
      const prismaError = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed',
        {
          code: 'P2002',
          clientVersion: '6.19.3',
          meta: { target: ['slug'] },
        },
      );

      txMock.organization.findUnique.mockResolvedValue({
        id: createdTenant.id,
        name: createdTenant.name,
        slug: createdTenant.slug,
      });

      txMock.organization.update.mockRejectedValue(prismaError);

      await expect(
        service.update(
          createdTenant.id,
          { slug: 'existing-slug' },
          platformAdmin,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('should reject a non-platform administrator', async () => {
      await expect(
        service.update(
          createdTenant.id,
          { name: 'New Name' },
          tenantAdmin,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('suspend', () => {
    it('should suspend an active organisation and audit the change', async () => {
      txMock.organization.findUnique.mockResolvedValue({
        id: createdTenant.id,
        name: createdTenant.name,
        slug: createdTenant.slug,
        isActive: true,
      });

      const suspendedTenant = {
        ...createdTenant,
        isActive: false,
      };

      txMock.organization.update.mockResolvedValue(suspendedTenant);
      txMock.auditLog.create.mockResolvedValue({});

      await expect(
        service.suspend(createdTenant.id, platformAdmin, '127.0.0.1'),
      ).resolves.toEqual(suspendedTenant);

      expect(txMock.organization.update).toHaveBeenCalledWith({
        where: { id: createdTenant.id },
        data: { isActive: false },
        select: {
          id: true,
          name: true,
          slug: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      expect(txMock.auditLog.create).toHaveBeenCalledWith({
        data: {
          orgId: createdTenant.id,
          userId: platformAdmin.id,
          action: 'ORGANIZATION_SUSPENDED',
          entity: 'Organization',
          entityId: createdTenant.id,
          metadata: {
            previousStatus: 'ACTIVE',
            newStatus: 'SUSPENDED',
          },
          ipAddress: '127.0.0.1',
        },
      });
    });

    it('should not create a duplicate audit event when already suspended', async () => {
      const suspendedTenant = {
        id: createdTenant.id,
        name: createdTenant.name,
        slug: createdTenant.slug,
        isActive: false,
      };

      txMock.organization.findUnique.mockResolvedValue(suspendedTenant);

      await expect(
        service.suspend(createdTenant.id, platformAdmin),
      ).resolves.toEqual(suspendedTenant);

      expect(txMock.organization.update).not.toHaveBeenCalled();
      expect(txMock.auditLog.create).not.toHaveBeenCalled();
    });

    it('should reject a missing organisation', async () => {
      txMock.organization.findUnique.mockResolvedValue(null);

      await expect(
        service.suspend('missing-id', platformAdmin),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('reactivate', () => {
    it('should reactivate a suspended organisation and audit the change', async () => {
      txMock.organization.findUnique.mockResolvedValue({
        id: createdTenant.id,
        name: createdTenant.name,
        slug: createdTenant.slug,
        isActive: false,
      });

      const reactivatedTenant = {
        ...createdTenant,
        isActive: true,
      };

      txMock.organization.update.mockResolvedValue(reactivatedTenant);
      txMock.auditLog.create.mockResolvedValue({});

      await expect(
        service.reactivate(createdTenant.id, platformAdmin, '127.0.0.1'),
      ).resolves.toEqual(reactivatedTenant);

      expect(txMock.organization.update).toHaveBeenCalledWith({
        where: { id: createdTenant.id },
        data: { isActive: true },
        select: {
          id: true,
          name: true,
          slug: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      expect(txMock.auditLog.create).toHaveBeenCalledWith({
        data: {
          orgId: createdTenant.id,
          userId: platformAdmin.id,
          action: 'ORGANIZATION_REACTIVATED',
          entity: 'Organization',
          entityId: createdTenant.id,
          metadata: {
            previousStatus: 'SUSPENDED',
            newStatus: 'ACTIVE',
          },
          ipAddress: '127.0.0.1',
        },
      });
    });

    it('should not create a duplicate audit event when already active', async () => {
      txMock.organization.findUnique.mockResolvedValue({
        id: createdTenant.id,
        name: createdTenant.name,
        slug: createdTenant.slug,
        isActive: true,
      });

      await expect(
        service.reactivate(createdTenant.id, platformAdmin),
      ).resolves.toEqual({
        id: createdTenant.id,
        name: createdTenant.name,
        slug: createdTenant.slug,
        isActive: true,
      });

      expect(txMock.organization.update).not.toHaveBeenCalled();
      expect(txMock.auditLog.create).not.toHaveBeenCalled();
    });

    it('should reject a non-platform administrator', async () => {
      await expect(
        service.reactivate(createdTenant.id, tenantAdmin),
      ).rejects.toThrow(ForbiddenException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });
  });
});
