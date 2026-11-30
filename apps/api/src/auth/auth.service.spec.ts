
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import * as argon2 from 'argon2';
import { AuthService } from './auth.service';
import { MfaService } from './mfa.service';

jest.mock('argon2', () => ({
  verify: jest.fn(),
}));

describe('AuthService', () => {
  let service: AuthService;

  const prismaMock = {
    user: {
      findMany: jest.fn(),
    },
    organization: {
      findUnique: jest.fn(),
    },
  };

  const mfaMock = { limit: jest.fn().mockResolvedValue(undefined), begin: jest.fn(), complete: jest.fn() };
  const jwtMock = {
    signAsync: jest.fn(),
  };

  const testUser = {
    id: 'user-id',
    email: 'admin@example.com',
    name: 'Test Admin',
    password: 'hashed-password',
    role: 'SUPER_ADMIN',
    orgId: null,
    isActive: true,
  };

  const tenantUser = {
    ...testUser,
    id: 'tenant-user-id',
    email: 'tenant-admin@example.com',
    role: 'ADMIN',
    orgId: 'organization-id',
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mfaMock.begin.mockResolvedValue({ mfaRequired: true, mode: 'LOGIN', challenge: 'restricted-challenge', expiresIn: 300 });
    prismaMock.organization.findUnique.mockResolvedValue({ isActive: true });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: JwtService, useValue: jwtMock },
        { provide: MfaService, useValue: mfaMock },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('login', () => {
    it.each(['SUPER_ADMIN', 'ADMIN', 'ANALYST', 'MERCHANT_OWNER', 'VIEWER'])('accepts verified phone and normalized email for %s', async (role) => {
      const user = { ...testUser, role, phone: '+2348012345678', phoneVerifiedNumber: '+2348012345678', phoneVerifiedAt: new Date() };
      prismaMock.user.findMany.mockResolvedValue([user]);
      (argon2.verify as jest.Mock).mockResolvedValue(true);
      jwtMock.signAsync.mockResolvedValue('jwt');
      await expect(service.login({ identifier: ' +2348012345678 ', password: 'same-password' })).resolves.toMatchObject({ mfaRequired: true, mode: 'LOGIN' });
      expect(prismaMock.user.findMany).toHaveBeenCalledWith({ where: { phone: user.phone, phoneVerifiedNumber: user.phone, phoneVerifiedAt: { not: null } }, take: 2 });
      await expect(service.login({ identifier: ' ADMIN@EXAMPLE.COM ', password: 'same-password' })).resolves.toMatchObject({ mfaRequired: true, mode: 'LOGIN' });
    });
    it.each(['08012345678', '+0', '+234 8012345678', 'invalid', ''])('rejects ambiguous or invalid identifiers: %s', async (identifier) => {
      await expect(service.login({ identifier, password: 'password' })).rejects.toMatchObject({ status: 401 });
      expect(prismaMock.user.findMany).not.toHaveBeenCalled();
    });
    it('rejects conflicting identifier fields', async () => {
      await expect(service.login({ identifier: '+2348012345678', email: testUser.email, password: 'password' })).rejects.toMatchObject({ status: 401 });
    });
    it('rejects a pending account before password verification even if marked active', async () => {
      prismaMock.user.findMany.mockResolvedValue([{ ...tenantUser, activationStatus: 'PENDING_ACTIVATION' }]);
      await expect(service.login({ email: tenantUser.email, password: 'unused' }))
        .rejects.toMatchObject({ status: 401 });
      expect(argon2.verify).not.toHaveBeenCalled();
      expect(jwtMock.signAsync).not.toHaveBeenCalled();
    });
    it('should authenticate a valid SUPER_ADMIN and generate an access token', async () => {
      prismaMock.user.findMany.mockResolvedValue([testUser]);
      (argon2.verify as jest.Mock).mockResolvedValue(true);
      jwtMock.signAsync.mockResolvedValue('test-access-token');

      const result = await service.login({
        email: ' ADMIN@EXAMPLE.COM ',
        password: 'SecurePassword123!',
      });

      expect(prismaMock.user.findMany).toHaveBeenCalledWith({
        where: { email: { equals: 'admin@example.com', mode: 'insensitive' } },
        take: 2,
      });

      expect(argon2.verify).toHaveBeenCalledWith(
        'hashed-password',
        'SecurePassword123!',
      );

      expect(prismaMock.organization.findUnique).not.toHaveBeenCalled();

      expect(jwtMock.signAsync).not.toHaveBeenCalled();
      expect(result).toMatchObject({ mfaRequired: true, mode: 'LOGIN' });
      expect(result).not.toHaveProperty('accessToken');
    });

    it('should authenticate a tenant user when the organisation is active', async () => {
      prismaMock.user.findMany.mockResolvedValue([tenantUser]);
      prismaMock.organization.findUnique.mockResolvedValue({
        isActive: true,
      });
      (argon2.verify as jest.Mock).mockResolvedValue(true);
      jwtMock.signAsync.mockResolvedValue('tenant-access-token');

      const result = await service.login({
        email: tenantUser.email,
        password: 'SecurePassword123!',
      });

      expect(prismaMock.organization.findUnique).toHaveBeenCalledWith({
        where: { id: tenantUser.orgId },
        select: {
          isActive: true,
        },
      });

      expect(jwtMock.signAsync).not.toHaveBeenCalled();
      expect(result).toMatchObject({ mfaRequired: true });
    });

    it('should reject login when the organisation is suspended', async () => {
      prismaMock.user.findMany.mockResolvedValue([tenantUser]);
      prismaMock.organization.findUnique.mockResolvedValue({
        isActive: false,
      });
      (argon2.verify as jest.Mock).mockResolvedValue(true);

      await expect(
        service.login({
          email: tenantUser.email,
          password: 'SecurePassword123!',
        }),
      ).rejects.toThrow(
        'Invalid email or phone number or password.',
      );

      expect(prismaMock.organization.findUnique).toHaveBeenCalledWith({
        where: { id: tenantUser.orgId },
        select: {
          isActive: true,
        },
      });

      expect(jwtMock.signAsync).not.toHaveBeenCalled();
    });

    it('should reject login when the organisation no longer exists', async () => {
      prismaMock.user.findMany.mockResolvedValue([tenantUser]);
      prismaMock.organization.findUnique.mockResolvedValue(null);
      (argon2.verify as jest.Mock).mockResolvedValue(true);

      await expect(
        service.login({
          email: tenantUser.email,
          password: 'SecurePassword123!',
        }),
      ).rejects.toThrow(
        'Invalid email or phone number or password.',
      );

      expect(jwtMock.signAsync).not.toHaveBeenCalled();
    });

    it('should reject an email that does not match any account', async () => {
      prismaMock.user.findMany.mockResolvedValue([]);

      await expect(
        service.login({
          email: 'unknown@example.com',
          password: 'SomePassword123!',
        }),
      ).rejects.toThrow('Invalid email or phone number or password.');

      expect(argon2.verify).not.toHaveBeenCalled();
      expect(prismaMock.organization.findUnique).not.toHaveBeenCalled();
      expect(jwtMock.signAsync).not.toHaveBeenCalled();
    });

    it('should reject an email matching multiple accounts', async () => {
      prismaMock.user.findMany.mockResolvedValue([
        testUser,
        { ...testUser, id: 'another-user-id' },
      ]);

      await expect(
        service.login({
          email: testUser.email,
          password: 'SomePassword123!',
        }),
      ).rejects.toThrow('Invalid email or phone number or password.');

      expect(argon2.verify).not.toHaveBeenCalled();
      expect(prismaMock.organization.findUnique).not.toHaveBeenCalled();
      expect(jwtMock.signAsync).not.toHaveBeenCalled();
    });

    it('should reject an inactive account', async () => {
      prismaMock.user.findMany.mockResolvedValue([
        { ...testUser, isActive: false },
      ]);

      await expect(
        service.login({
          email: testUser.email,
          password: 'SecurePassword123!',
        }),
      ).rejects.toThrow('Invalid email or phone number or password.');

      expect(argon2.verify).not.toHaveBeenCalled();
      expect(prismaMock.organization.findUnique).not.toHaveBeenCalled();
      expect(jwtMock.signAsync).not.toHaveBeenCalled();
    });

    it('should reject an incorrect password', async () => {
      prismaMock.user.findMany.mockResolvedValue([testUser]);
      (argon2.verify as jest.Mock).mockResolvedValue(false);

      await expect(
        service.login({
          email: testUser.email,
          password: 'WrongPassword123!',
        }),
      ).rejects.toThrow('Invalid email or phone number or password.');

      expect(prismaMock.organization.findUnique).not.toHaveBeenCalled();
      expect(jwtMock.signAsync).not.toHaveBeenCalled();
    });
  });
});
