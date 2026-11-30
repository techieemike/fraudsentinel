
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma, Role } from '@prisma/client';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';
import { InvitationService } from '../onboarding/invitation.service';

describe('UsersService', () => {
  let service: UsersService;
  const invitations = { issueUser: jest.fn(), issueMember: jest.fn() };

  const tenantAdmin = {
    id: 'tenant-admin-id',
    email: 'admin@acme.test',
    name: 'Acme Admin',
    role: Role.ADMIN,
    orgId: 'tenant-123',
  };

  const platformAdmin = {
    id: 'platform-admin-id',
    email: 'platform@example.test',
    name: 'Platform Admin',
    role: Role.SUPER_ADMIN,
    orgId: null,
  };

  const analyst = {
    id: 'analyst-id',
    email: 'analyst@acme.test',
    name: 'Acme Analyst',
    role: Role.ANALYST,
    orgId: 'tenant-123',
  };

  const createDto = {
    name: 'New Analyst',
    email: 'new.analyst@acme.test',
    password: 'StrongTestPassword123!',
    phone: '+2348012345678',
    role: Role.ANALYST,
  };

  const createdUser = {
    id: 'new-user-id',
    orgId: 'tenant-123',
    email: createDto.email,
    name: createDto.name,
    role: Role.ANALYST,
    phone: null,
    avatar: null,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const txMock = {
    $queryRaw: jest.fn(),
    user: {
      create: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
  };

  const prismaMock = {
    $transaction: jest.fn(),
    user: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    organization: {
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
    invitations.issueUser.mockReset();
    mockTransaction();

    prismaMock.organization.findUnique.mockResolvedValue({
      isActive: true,
    });

    txMock.auditLog.create.mockResolvedValue({});
    txMock.$queryRaw.mockResolvedValue([{ locked: 1 }]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: InvitationService, useValue: invitations },
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('findAll', () => {
    it('should return only users belonging to the administrator organisation', async () => {
      prismaMock.user.findMany.mockResolvedValue([createdUser]);

      await expect(
        service.findAll(tenantAdmin),
      ).resolves.toEqual([createdUser]);

      expect(prismaMock.user.findMany).toHaveBeenCalledWith({
        where: { orgId: tenantAdmin.orgId },
        select: expect.objectContaining({
          id: true,
          email: true,
          name: true,
          role: true,
          isActive: true,
        }),
        orderBy: { createdAt: 'desc' },
      });
    });

    it('should reject a non-ADMIN user', async () => {
      await expect(
        service.findAll(analyst),
      ).rejects.toThrow(ForbiddenException);

      expect(prismaMock.user.findMany).not.toHaveBeenCalled();
    });

    it('should reject an inactive organisation', async () => {
      prismaMock.organization.findUnique.mockResolvedValue({
        isActive: false,
      });

      await expect(
        service.findAll(tenantAdmin),
      ).rejects.toThrow(ForbiddenException);

      expect(prismaMock.user.findMany).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('should return a user within the administrator organisation', async () => {
      prismaMock.user.findFirst.mockResolvedValue(createdUser);

      await expect(
        service.findOne(createdUser.id, tenantAdmin),
      ).resolves.toEqual(createdUser);

      expect(prismaMock.user.findFirst).toHaveBeenCalledWith({
        where: {
          id: createdUser.id,
          orgId: tenantAdmin.orgId,
        },
        select: expect.objectContaining({
          id: true,
          email: true,
          role: true,
        }),
      });
    });

    it('should not expose users from another organisation', async () => {
      prismaMock.user.findFirst.mockResolvedValue(null);

      await expect(
        service.findOne('another-tenant-user', tenantAdmin),
      ).rejects.toThrow(NotFoundException);

      expect(prismaMock.user.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'another-tenant-user',
            orgId: tenantAdmin.orgId,
          },
        }),
      );
    });
  });

  describe('create', () => {
    it('delegates invitation creation and exposes only safe invitation metadata', async () => {
      const result = { id: 'invitation-id', expiresAt: new Date(), deliveryStatus: 'QUEUED' };
      invitations.issueUser.mockResolvedValue({ ...result, token: 'must-not-escape', password: 'must-not-escape' });
      await expect(service.create(createDto, tenantAdmin, '127.0.0.1')).resolves.toEqual({ invitation: result });
      expect(invitations.issueUser).toHaveBeenCalledWith(tenantAdmin, {
        name: createDto.name, email: createDto.email, phone: createDto.phone, role: createDto.role,
      });
      expect(txMock.user.create).not.toHaveBeenCalled();
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should reject an ADMIN role assignment by a tenant administrator', async () => {
      await expect(
        service.create(
          {
            ...createDto,
            role: Role.ADMIN,
          },
          tenantAdmin,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should reject a SUPER_ADMIN role assignment by a tenant administrator', async () => {
      await expect(
        service.create(
          {
            ...createDto,
            role: Role.SUPER_ADMIN,
          },
          tenantAdmin,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should reject a non-ADMIN actor', async () => {
      await expect(
        service.create(createDto, analyst),
      ).rejects.toThrow(ForbiddenException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('propagates invitation identity conflicts', async () => {
      invitations.issueUser.mockRejectedValue(new ConflictException('An invitation already exists.'));
      await expect(service.create(createDto, tenantAdmin)).rejects.toThrow(ConflictException);
      expect(txMock.user.create).not.toHaveBeenCalled();
    });
  });

  describe('provisionTenantAdmin', () => {
    const dto = { name: 'New Administrator', email: 'new@example.com', phone: '+2348012345678', role: Role.ADMIN };
    it('creates an invitation without creating an active account or password', async () => {
      const expiresAt = new Date();
      invitations.issueMember.mockResolvedValue({ id: 'invite', expiresAt });
      await expect(service.provisionTenantAdmin('tenant-123', dto, platformAdmin)).resolves.toEqual({ invitation: { id: 'invite', expiresAt, deliveryStatus: 'QUEUED' } });
      expect(invitations.issueMember).toHaveBeenCalledWith(platformAdmin, { ...dto, orgId: 'tenant-123', kind: 'INDIVIDUAL', capacity: 1 });
      expect(txMock.user.create).not.toHaveBeenCalled();
    });
    it('denies tenant administrators and other roles', async () => {
      await expect(service.provisionTenantAdmin('tenant-123', dto, tenantAdmin)).rejects.toThrow(ForbiddenException);
      await expect(service.provisionTenantAdmin('tenant-123', dto, analyst)).rejects.toThrow(ForbiddenException);
      expect(invitations.issueMember).not.toHaveBeenCalled();
    });
    it('rejects role escalation and propagates identity and tenant conflicts', async () => {
      await expect(service.provisionTenantAdmin('tenant-123', { ...dto, role: Role.SUPER_ADMIN }, platformAdmin)).rejects.toThrow(BadRequestException);
      invitations.issueMember.mockRejectedValue(new ConflictException('Duplicate identity'));
      await expect(service.provisionTenantAdmin('tenant-123', dto, platformAdmin)).rejects.toThrow(ConflictException);
      invitations.issueMember.mockRejectedValue(new ForbiddenException('Inactive organisation'));
      await expect(service.provisionTenantAdmin('tenant-123', dto, platformAdmin)).rejects.toThrow(ForbiddenException);
      expect(txMock.user.create).not.toHaveBeenCalled();
    });
  });
  describe('update', () => {
    it('keeps an onboarding applicant’s invitation role fixed until approval', async () => {
      txMock.user.findFirst.mockResolvedValue({ ...createdUser, activationStatus: 'PENDING_ACTIVATION' });
      await expect(service.update(createdUser.id, { role: Role.VIEWER }, tenantAdmin)).rejects.toThrow(ForbiddenException);
      expect(txMock.user.update).not.toHaveBeenCalled();
    });
    it('should reject a user belonging to another organisation', async () => {
      txMock.user.findFirst.mockResolvedValue(null);

      await expect(
        service.update(
          'another-tenant-user',
          { role: Role.VIEWER },
          tenantAdmin,
        ),
      ).rejects.toThrow(NotFoundException);

      expect(txMock.user.update).not.toHaveBeenCalled();
    });

    it('should prevent tenant administrators from modifying another ADMIN', async () => {
      txMock.user.findFirst.mockResolvedValue({
        ...createdUser,
        role: Role.ADMIN,
      });

      await expect(
        service.update(
          'another-admin-id',
          { role: Role.VIEWER },
          tenantAdmin,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(txMock.user.update).not.toHaveBeenCalled();
    });

    it.each([
      { name: 'Changed Name' },
      { email: 'changed@example.com' },
      { phone: '+2348012345678' },
    ])('rejects personal identity changes before any user write (%j)', async (changes) => {
      await expect(service.update('user-id', { ...changes, role: Role.VIEWER }, tenantAdmin))
        .rejects.toThrow(ForbiddenException);
      expect(txMock.user.update).not.toHaveBeenCalled();
      expect(txMock.auditLog.create).not.toHaveBeenCalled();
    });

    it('restricts an authorised role update to the tenant and eligible target roles', async () => {
      txMock.user.findFirst.mockResolvedValue({ ...createdUser, role: Role.ANALYST });
      txMock.user.update.mockResolvedValue({ ...createdUser, role: Role.VIEWER });

      await service.update(createdUser.id, { role: Role.VIEWER }, tenantAdmin);

      expect(txMock.user.update).toHaveBeenCalledWith(expect.objectContaining({
        where: {
          id: createdUser.id,
          orgId: tenantAdmin.orgId,
          role: { in: [Role.ANALYST, Role.MERCHANT_OWNER, Role.VIEWER] },
        },
        data: { role: Role.VIEWER },
      }));
    });
  });

  describe('activate', () => {
    it('blocks activation of a pending account', async () => {
      txMock.user.findFirst.mockResolvedValue({ id: analyst.id, role: Role.ANALYST, isActive: false, activationStatus: 'PENDING_ACTIVATION' });
      await expect(service.activate(analyst.id, tenantAdmin)).rejects.toThrow(ConflictException);
      expect(txMock.user.update).not.toHaveBeenCalled();
      expect(txMock.auditLog.create).not.toHaveBeenCalled();
    });
    it('reactivates a verified user within the tenant', async () => {
      txMock.user.findFirst.mockResolvedValue({ id: analyst.id, role: Role.ANALYST, isActive: false, activationStatus: 'ACTIVE' });
      txMock.user.update.mockResolvedValue({ ...createdUser, id: analyst.id });
      await service.activate(analyst.id, tenantAdmin);
      expect(txMock.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: analyst.id, orgId: tenantAdmin.orgId, role: { in: [Role.ANALYST, Role.MERCHANT_OWNER, Role.VIEWER] }, isActive: false, activationStatus: 'ACTIVE' }, data: { isActive: true } }));
    });
  });

  describe('deactivate', () => {
    it('should prevent an administrator from deactivating their own account', async () => {
      await expect(
        service.deactivate(tenantAdmin.id, tenantAdmin),
      ).rejects.toThrow(BadRequestException);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should deactivate an eligible user and record an audit event', async () => {
      txMock.user.findFirst.mockResolvedValue({
        id: analyst.id,
        role: Role.ANALYST,
        isActive: true,
      });

      txMock.user.update.mockResolvedValue({
        ...createdUser,
        id: analyst.id,
        email: analyst.email,
        name: analyst.name,
        role: analyst.role,
        isActive: false,
      });

      await expect(
        service.deactivate(analyst.id, tenantAdmin, '127.0.0.1'),
      ).resolves.toMatchObject({
        id: analyst.id,
        isActive: false,
      });

      expect(txMock.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: analyst.id, orgId: tenantAdmin.orgId, isActive: true, role: { in: [Role.ANALYST, Role.MERCHANT_OWNER, Role.VIEWER] } },
          data: { isActive: false },
        }),
      );

      expect(txMock.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'USER_DEACTIVATED',
            entityId: analyst.id,
          }),
        }),
      );
    });

    it('should prevent deactivation of an organisation ADMIN', async () => {
      txMock.user.findFirst.mockResolvedValue({
        id: 'another-admin-id',
        role: Role.ADMIN,
        isActive: true,
      });

      await expect(
        service.deactivate('another-admin-id', tenantAdmin),
      ).rejects.toThrow(ForbiddenException);

      expect(txMock.user.update).not.toHaveBeenCalled();
    });
  });
});
