
import { Test, TestingModule } from '@nestjs/testing';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { PERMISSIONS_KEY } from '../auth/permissions/permissions.decorator';
import { RolesGuard } from '../auth/roles/roles.guard';
import { ROLES_KEY } from '../auth/roles/roles.decorator';
import { CreateUserDto } from './dto/create-user.dto';
import { ProvisionTenantAdminDto } from './dto/provision-tenant-admin.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

describe('UsersController', () => {
  let controller: UsersController;

  const usersServiceMock = {
    findAll: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    activate: jest.fn(),
    deactivate: jest.fn(),
    provisionTenantAdmin: jest.fn(),
  };

  const actor = {
    id: 'admin-id',
    email: 'admin@example.com',
    name: 'Test Admin',
    role: Role.ADMIN,
    orgId: 'org-id',
  };

  const request = {
    user: actor,
    ip: '127.0.0.1',
  } as never;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        {
          provide: UsersService,
          useValue: usersServiceMock,
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .compile();

    controller = module.get<UsersController>(UsersController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findAll', () => {
    it('should pass the authenticated actor to UsersService', async () => {
      const users = [{ id: 'user-1', name: 'Analyst' }];
      usersServiceMock.findAll.mockResolvedValue(users);

      await expect(controller.findAll(request)).resolves.toEqual(users);

      expect(usersServiceMock.findAll).toHaveBeenCalledWith(actor);
      expect(usersServiceMock.findAll).toHaveBeenCalledTimes(1);
    });
  });

  describe('findOne', () => {
    it('should pass the user ID and authenticated actor to UsersService', async () => {
      const user = { id: 'user-1', name: 'Analyst' };
      usersServiceMock.findOne.mockResolvedValue(user);

      await expect(
        controller.findOne('user-1', request),
      ).resolves.toEqual(user);

      expect(usersServiceMock.findOne).toHaveBeenCalledWith(
        'user-1',
        actor,
      );
    });
  });

  describe('create', () => {
    it('should pass the DTO, actor and request IP to UsersService', async () => {
      const dto: CreateUserDto = {
        name: 'Test Analyst',
        email: 'analyst@example.com',
        phone: '+2348012345678',
        role: Role.ANALYST,
      };

      const user = { invitation: {
        id: 'invitation-id',
        expiresAt: new Date(),
        deliveryStatus: 'QUEUED',
      } };

      usersServiceMock.create.mockResolvedValue(user);

      await expect(
        controller.create(dto, request),
      ).resolves.toEqual(user);

      expect(usersServiceMock.create).toHaveBeenCalledWith(
        dto,
        actor,
        '127.0.0.1',
      );
    });
  });

  describe('update', () => {
    it('should pass the user ID, DTO, actor and request IP to UsersService', async () => {
      const dto: UpdateUserDto = {
        name: 'Updated Analyst',
        role: Role.VIEWER,
      };

      const user = {
        id: 'user-1',
        name: 'Updated Analyst',
        role: Role.VIEWER,
      };

      usersServiceMock.update.mockResolvedValue(user);

      await expect(
        controller.update('user-1', dto, request),
      ).resolves.toEqual(user);

      expect(usersServiceMock.update).toHaveBeenCalledWith(
        'user-1',
        dto,
        actor,
        '127.0.0.1',
      );
    });
  });

  describe('activate', () => {
    it('should pass the user ID, actor and request IP to UsersService', async () => {
      const user = { id: 'user-1', isActive: true };
      usersServiceMock.activate.mockResolvedValue(user);

      await expect(
        controller.activate('user-1', request),
      ).resolves.toEqual(user);

      expect(usersServiceMock.activate).toHaveBeenCalledWith(
        'user-1',
        actor,
        '127.0.0.1',
      );
    });
  });

  describe('deactivate', () => {
    it('should pass the user ID, actor and request IP to UsersService', async () => {
      const user = { id: 'user-1', isActive: false };
      usersServiceMock.deactivate.mockResolvedValue(user);

      await expect(
        controller.deactivate('user-1', request),
      ).resolves.toEqual(user);

      expect(usersServiceMock.deactivate).toHaveBeenCalledWith(
        'user-1',
        actor,
        '127.0.0.1',
      );
    });
  });

  describe('provisionTenantAdmin', () => {
    it('should pass the organisation ID, DTO, actor and request IP to UsersService', async () => {
      const dto: ProvisionTenantAdminDto = {
        phone: '+2348012345678',
        name: 'Organisation Admin',
        email: 'org-admin@example.com',
        role: Role.ADMIN,
      };

      const user = {
        id: 'tenant-admin-id',
        orgId: 'org-id',
        role: Role.ADMIN,
      };

      usersServiceMock.provisionTenantAdmin.mockResolvedValue(user);

      await expect(
        controller.provisionTenantAdmin('org-id', dto, request),
      ).resolves.toEqual(user);

      expect(usersServiceMock.provisionTenantAdmin).toHaveBeenCalledWith(
        'org-id',
        dto,
        actor,
        '127.0.0.1',
      );
    });
  });

  describe('authorization metadata', () => {
    const prototype = UsersController.prototype;

    it('should require JWT authentication for every endpoint', () => {
      const guards = Reflect.getMetadata(
        GUARDS_METADATA,
        UsersController,
      );

      expect(guards).toContain(JwtAuthGuard);
    });

    it.each([
      ['findAll', 'users.read'],
      ['findOne', 'users.read'],
      ['create', 'users.manage'],
      ['update', 'users.manage'],
      ['activate', 'users.manage'],
      ['deactivate', 'users.manage'],
    ])('should require the correct permission for %s', (method, permission) => {
      const handler = prototype[method as keyof typeof prototype];

      expect(
        Reflect.getMetadata(PERMISSIONS_KEY, handler),
      ).toEqual([permission]);

      const guards = Reflect.getMetadata(GUARDS_METADATA, handler);

      expect(guards).toContain(PermissionsGuard);
    });

    it('should restrict tenant ADMIN provisioning to SUPER_ADMIN', () => {
      const handler = Object.getOwnPropertyDescriptor(
        prototype,
        'provisionTenantAdmin',
      )?.value;

      expect(handler).toBeDefined();

      expect(
        Reflect.getMetadata(ROLES_KEY, handler),
      ).toEqual([Role.SUPER_ADMIN]);

      const guards = Reflect.getMetadata(GUARDS_METADATA, handler);

      expect(guards).toContain(RolesGuard);
    });
  });
});
