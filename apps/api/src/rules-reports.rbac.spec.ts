import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ForbiddenException, ExecutionContext } from '@nestjs/common';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from './auth/jwt-auth/jwt-auth.guard';
import { PermissionsGuard } from './auth/permissions/permissions.guard';
import { PERMISSIONS_KEY } from './auth/permissions/permissions.decorator';
import { RulesController } from './rules/rules.controller';
import { ReportsController } from './reports/reports.controller';

describe('rules and reporting endpoint RBAC', () => {
  it('protects rule reads, management and test mode with distinct permissions', () => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RulesController.prototype.list)).toEqual(['rules.read']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RulesController.prototype.create)).toEqual(['rules.manage']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RulesController.prototype.update)).toEqual(['rules.manage']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RulesController.prototype.test)).toEqual(['rules.test']);
    expect(Reflect.getMetadata(GUARDS_METADATA, RulesController)).toEqual([JwtAuthGuard, PermissionsGuard]);
    expect(Reflect.getMetadata(PATH_METADATA, RulesController)).toBe('rules');
    expect(Reflect.getMetadata(METHOD_METADATA, RulesController.prototype.test)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PATH_METADATA, RulesController.prototype.test)).toBe('test');
  });

  it('protects report summaries and exports with separate permissions', () => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.summary)).toEqual(['dashboard.read']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.export)).toEqual(['transactions.export']);
    expect(Reflect.getMetadata(GUARDS_METADATA, ReportsController)).toEqual([JwtAuthGuard, PermissionsGuard]);
    expect(Reflect.getMetadata(PATH_METADATA, ReportsController)).toBe('reports');
    expect(Reflect.getMetadata(PATH_METADATA, ReportsController.prototype.export)).toBe('export');
    expect(Reflect.getMetadata(METHOD_METADATA, ReportsController.prototype.export)).toBe(RequestMethod.GET);
  });

  it('denies rule management when the role has no seeded permission', async () => {
    const reflector = new Reflector();
    reflector.getAllAndOverride = jest.fn().mockReturnValue(['rules.manage']);
    const prisma = { permission: { findMany: jest.fn().mockResolvedValue([]) } };
    const guard = new PermissionsGuard(reflector, prisma as never);
    const context = {
      getHandler: () => RulesController.prototype.create,
      getClass: () => RulesController,
      switchToHttp: () => ({
        getRequest: () => ({ user: { id: 'u1', role: Role.MERCHANT_OWNER, orgId: 'tenant-a' } }),
      }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows reporting summaries for a viewer with the seeded permission', async () => {
    const reflector = new Reflector();
    reflector.getAllAndOverride = jest.fn().mockReturnValue(['dashboard.read']);
    const prisma = { permission: { findMany: jest.fn().mockResolvedValue([{ action: 'dashboard.read' }]) } };
    const guard = new PermissionsGuard(reflector, prisma as never);
    const context = {
      getHandler: () => ReportsController.prototype.summary,
      getClass: () => ReportsController,
      switchToHttp: () => ({
        getRequest: () => ({ user: { id: 'u2', role: Role.VIEWER, orgId: 'tenant-a' } }),
      }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });
});
