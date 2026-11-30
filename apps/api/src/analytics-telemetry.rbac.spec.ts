import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ForbiddenException, ExecutionContext } from '@nestjs/common';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from './auth/jwt-auth/jwt-auth.guard';
import { PermissionsGuard } from './auth/permissions/permissions.guard';
import { PERMISSIONS_KEY } from './auth/permissions/permissions.decorator';
import { ModelsController } from './models/models.controller';
import { TransactionsController } from './transactions/transactions.controller';

describe('analytics and telemetry endpoint RBAC', () => {
  it('protects GET /transactions/analytics with dashboard.read', () => {
    const handler = TransactionsController.prototype.transactionAnalytics;

    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual(['dashboard.read']);
    expect(Reflect.getMetadata(GUARDS_METADATA, TransactionsController)).toEqual([
      JwtAuthGuard,
      PermissionsGuard,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, TransactionsController)).toBe('transactions');
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('analytics');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.GET);
  });

  it('protects GET /models/telemetry with models.read', () => {
    const handler = ModelsController.prototype.getTelemetry;

    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual(['models.read']);
    expect(Reflect.getMetadata(GUARDS_METADATA, ModelsController)).toEqual([
      JwtAuthGuard,
      PermissionsGuard,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, ModelsController)).toBe('models');
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('telemetry');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.GET);
  });

  it('denies an analytics request when the role lacks the seeded permission', async () => {
    const reflector = new Reflector();
    reflector.getAllAndOverride = jest.fn().mockReturnValue(['dashboard.read']);
    const prisma = {
      permission: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const guard = new PermissionsGuard(reflector, prisma as never);
    const context = {
      getHandler: () => TransactionsController.prototype.transactionAnalytics,
      getClass: () => TransactionsController,
      switchToHttp: () => ({
        getRequest: () => ({ user: { id: 'u1', role: Role.VIEWER, orgId: 'tenant-a' } }),
      }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.permission.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        role: Role.VIEWER,
        action: { in: ['dashboard.read'] },
      }),
    }));
  });

  it('allows a telemetry request when the role holds the scoped permission', async () => {
    const reflector = new Reflector();
    reflector.getAllAndOverride = jest.fn().mockReturnValue(['models.read']);
    const prisma = {
      permission: { findMany: jest.fn().mockResolvedValue([{ action: 'models.read' }]) },
    };
    const guard = new PermissionsGuard(reflector, prisma as never);
    const context = {
      getHandler: () => ModelsController.prototype.getTelemetry,
      getClass: () => ModelsController,
      switchToHttp: () => ({
        getRequest: () => ({ user: { id: 'u2', role: Role.ANALYST, orgId: 'tenant-a' } }),
      }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });
});
