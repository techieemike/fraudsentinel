import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service';
import { PERMISSIONS_KEY } from './permissions.decorator';

interface AuthenticatedRequest {
  user?: {
    id: string;
    role: string;
    orgId: string | null;
  };
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredActions = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredActions || requiredActions.length === 0) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();

    const user = request.user;

    if (!user) {
      throw new ForbiddenException('Authenticated user context is missing.');
    }

    const permissions = await this.prisma.permission.findMany({
      where: {
        role: user.role as never,
        action: { in: requiredActions },
        OR: [{ orgId: null }, { orgId: user.orgId ?? null }],
      },
      select: {
        action: true,
      },
    });

    const grantedActions = new Set(
      permissions.map((permission) => permission.action),
    );

    const hasAllPermissions = requiredActions.every((action) =>
      grantedActions.has(action),
    );

    if (!hasAllPermissions) {
      throw new ForbiddenException(
        'You do not have the required permissions.',
      );
    }

    return true;
  }
}