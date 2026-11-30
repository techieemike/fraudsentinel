import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PermissionsGuard } from './permissions.guard';

describe('PermissionsGuard', () => {
  let guard: PermissionsGuard;
  let reflector: jest.Mocked<Reflector>;

  let prisma: {
    permission: {
      findMany: jest.Mock;
    };
  };

  const createContext = (user?: {
    id: string;
    role: Role;
    orgId: string | null;
  }) =>
    ({
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn(),
    } as unknown as jest.Mocked<Reflector>;

    prisma = {
      permission: {
        findMany: jest.fn(),
      },
    };

    guard = new PermissionsGuard(
      reflector,
      prisma as unknown as PrismaService,
    );
  });

  it('allows access when no permissions are required', async () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);

    await expect(
      guard.canActivate(createContext()),
    ).resolves.toBe(true);

    expect(prisma.permission.findMany).not.toHaveBeenCalled();
  });

  it('allows access when all required permissions are granted', async () => {
    reflector.getAllAndOverride.mockReturnValue([
      'transactions.read',
      'transactions.review',
    ]);

    prisma.permission.findMany.mockResolvedValue([
      { action: 'transactions.read' },
      { action: 'transactions.review' },
    ]);

    await expect(
      guard.canActivate(
        createContext({
          id: 'user-1',
          role: Role.ANALYST,
          orgId: null,
        }),
      ),
    ).resolves.toBe(true);
  });

  it('rejects access when a required permission is missing', async () => {
    reflector.getAllAndOverride.mockReturnValue([
      'transactions.read',
      'transactions.block',
    ]);

    prisma.permission.findMany.mockResolvedValue([
      { action: 'transactions.read' },
    ]);

    await expect(
      guard.canActivate(
        createContext({
          id: 'user-1',
          role: Role.ANALYST,
          orgId: null,
        }),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects requests without an authenticated user', async () => {
    reflector.getAllAndOverride.mockReturnValue([
      'transactions.read',
    ]);

    await expect(
      guard.canActivate(createContext()),
    ).rejects.toThrow(ForbiddenException);

    expect(prisma.permission.findMany).not.toHaveBeenCalled();
  });

  it('checks global and matching organisation permissions', async () => {
    reflector.getAllAndOverride.mockReturnValue([
      'transactions.read',
    ]);

    prisma.permission.findMany.mockResolvedValue([
      { action: 'transactions.read' },
    ]);

    await guard.canActivate(
      createContext({
        id: 'user-1',
        role: Role.ANALYST,
        orgId: 'org-123',
      }),
    );

    expect(prisma.permission.findMany).toHaveBeenCalledWith({
      where: {
        role: Role.ANALYST,
        action: { in: ['transactions.read'] },
        OR: [{ orgId: null }, { orgId: 'org-123' }],
      },
      select: {
        action: true,
      },
    });
  });
});