
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtStrategy } from './jwt.strategy';

describe('JwtStrategy', () => {
  let strategy: JwtStrategy;

  const prismaMock = {
    user: {
      findUnique: jest.fn(),
    },
  };

  const configMock = {
    getOrThrow: jest.fn().mockReturnValue('test-jwt-secret'),
  };

  const activeTenantUser = {
    id: 'tenant-user-id',
    email: 'tenant@example.com',
    name: 'Tenant Admin',
    role: 'ADMIN',
    orgId: 'organization-id',
    isActive: true,
    mfaCredentials: [{ id: 'credential' }],
    org: {
      isActive: true,
    mfaCredentials: [{ id: 'credential' }],
    },
  };

  const superAdmin = {
    id: 'super-admin-id',
    email: 'admin@example.com',
    name: 'Super Admin',
    role: 'SUPER_ADMIN',
    orgId: null,
    isActive: true,
    mfaCredentials: [{ id: 'credential' }],
    org: null,
  };

  beforeEach(() => {
    jest.clearAllMocks();

    configMock.getOrThrow.mockReturnValue('test-jwt-secret');

    strategy = new JwtStrategy(
      configMock as unknown as ConfigService,
      prismaMock as unknown as PrismaService,
    );
  });

  describe('validate', () => {
    it.each(['SUPER_ADMIN', 'ADMIN', 'ANALYST', 'MERCHANT_OWNER', 'VIEWER'])('reports persisted phone status for %s and ignores token-supplied flags', async role => {
      const persisted = { ...activeTenantUser, role, phone: '+2348012345678',
        phoneVerifiedNumber: '+2348012345678', phoneVerifiedAt: new Date() };
      const payload = { sub: persisted.id, email: persisted.email, phoneLoginEnabled: false };
      prismaMock.user.findUnique.mockResolvedValue(persisted);
      await expect(strategy.validate({ ...payload, mfa: true, mfaCredentialId: 'credential' })).resolves.toMatchObject({ role, phoneLoginEnabled: true });
      prismaMock.user.findUnique.mockResolvedValue({ ...persisted, phoneVerifiedAt: null });
      const spoofedPayload = { ...payload, phoneLoginEnabled: true };
      await expect(strategy.validate({ ...spoofedPayload, mfa: true, mfaCredentialId: 'credential' })).resolves.toMatchObject({ phoneLoginEnabled: false });
    });
    it.each([
      { phone: '+2348012345678', phoneVerifiedNumber: null, phoneVerifiedAt: new Date() },
      { phone: '+2348012345678', phoneVerifiedNumber: '+2348099999999', phoneVerifiedAt: new Date() },
      { phone: null, phoneVerifiedNumber: null, phoneVerifiedAt: null },
    ])('does not infer ownership from an absent or mismatched binding: %j', async fields => {
      prismaMock.user.findUnique.mockResolvedValue({ ...activeTenantUser, ...fields });
      await expect(strategy.validate({ mfa: true, mfaCredentialId: 'credential', sub: activeTenantUser.id, email: activeTenantUser.email })).resolves.toMatchObject({ phoneLoginEnabled: false });
    });
    it('should authenticate an active tenant user in an active organisation', async () => {
      prismaMock.user.findUnique.mockResolvedValue(activeTenantUser);

      const result = await strategy.validate({ mfa: true, mfaCredentialId: 'credential',
        sub: activeTenantUser.id,
        email: activeTenantUser.email,
      });

      expect(prismaMock.user.findUnique).toHaveBeenCalledWith({
        where: { id: activeTenantUser.id },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          orgId: true,
          isActive: true,
          activationStatus: true,
          authVersion: true,
          phone: true,
          phoneVerifiedNumber: true,
          phoneVerifiedAt: true,
          mfaCredentials: { where: { revokedAt: null, enabledAt: { not: null } }, select: { id: true }, take: 1 },
          org: {
            select: {
              isActive: true,
            },
          },
        },
      });

      expect(result).toEqual({
        id: activeTenantUser.id,
        email: activeTenantUser.email,
        name: activeTenantUser.name,
        role: activeTenantUser.role,
        orgId: activeTenantUser.orgId,
        phoneLoginEnabled: false,
      });
    });

    it('should reject a user whose account does not exist', async () => {
      prismaMock.user.findUnique.mockResolvedValue(null);

      await expect(
        strategy.validate({ mfa: true, mfaCredentialId: 'credential',
          sub: 'missing-user-id',
          email: 'missing@example.com',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('rejects both versionless and old-version sessions after password recovery', async () => {
      prismaMock.user.findUnique.mockResolvedValue({ ...activeTenantUser, authVersion: 1 });
      await expect(strategy.validate({ mfa: true, mfaCredentialId: 'credential', sub: activeTenantUser.id, email: activeTenantUser.email })).rejects.toThrow('Session expired.');
      await expect(strategy.validate({ mfa: true, mfaCredentialId: 'credential', sub: activeTenantUser.id, email: activeTenantUser.email, authVersion: 0 })).rejects.toThrow('Session expired.');
      await expect(strategy.validate({ mfa: true, mfaCredentialId: 'credential', sub: activeTenantUser.id, email: activeTenantUser.email, authVersion: 1 })).resolves.toMatchObject({ id: activeTenantUser.id });
    });

    it('rejects a pending account even if marked active', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        ...activeTenantUser, activationStatus: 'PENDING_ACTIVATION',
      });
      await expect(strategy.validate({ mfa: true, mfaCredentialId: 'credential', sub: activeTenantUser.id, email: activeTenantUser.email }))
        .rejects.toThrow(UnauthorizedException);
    });

    it('should reject an inactive user', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        ...activeTenantUser,
        isActive: false,
      });

      await expect(
        strategy.validate({ mfa: true, mfaCredentialId: 'credential',
          sub: activeTenantUser.id,
          email: activeTenantUser.email,
        }),
      ).rejects.toThrow('Invalid or inactive account.');
    });

    it('should reject a user whose organisation is suspended', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        ...activeTenantUser,
        org: {
          isActive: false,
        },
      });

      await expect(
        strategy.validate({ mfa: true, mfaCredentialId: 'credential',
          sub: activeTenantUser.id,
          email: activeTenantUser.email,
        }),
      ).rejects.toThrow(
        'This organisation is inactive. Access has been suspended.',
      );
    });

    it('should reject a tenant user whose organisation no longer exists', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        ...activeTenantUser,
        org: null,
      });

      await expect(
        strategy.validate({ mfa: true, mfaCredentialId: 'credential',
          sub: activeTenantUser.id,
          email: activeTenantUser.email,
        }),
      ).rejects.toThrow(
        'This organisation is inactive. Access has been suspended.',
      );
    });

    it('should authenticate an active SUPER_ADMIN without an organisation', async () => {
      prismaMock.user.findUnique.mockResolvedValue(superAdmin);

      const result = await strategy.validate({ mfa: true, mfaCredentialId: 'credential',
        sub: superAdmin.id,
        email: superAdmin.email,
      });

      expect(result).toEqual({
        id: superAdmin.id,
        email: superAdmin.email,
        name: superAdmin.name,
        role: superAdmin.role,
        orgId: null,
        phoneLoginEnabled: false,
      });
    });
  });
});
