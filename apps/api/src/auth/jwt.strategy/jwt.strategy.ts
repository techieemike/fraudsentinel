
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { phoneLoginEnabled } from '../login-identifier';

interface JwtPayload {
  sub: string;
  email: string;
  authVersion?: number;
  mfa?: boolean;
  mfaCredentialId?: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
    });
  }

  async validate(payload: JwtPayload) {
    if (payload.mfa !== true || !payload.mfaCredentialId) throw new UnauthorizedException('Complete authenticator sign-in.');
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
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

    if (!user || !user.isActive || user.activationStatus === 'PENDING_ACTIVATION') {
      throw new UnauthorizedException('Invalid or inactive account.');
    }
    if ((payload.authVersion ?? 0) !== (user.authVersion ?? 0)) {
      throw new UnauthorizedException('Session expired. Sign in again.');
    }
    if (!user.mfaCredentials.some(credential => credential.id === payload.mfaCredentialId)) throw new UnauthorizedException('Authenticator session has been revoked.');

    if (user.orgId !== null && (!user.org || !user.org.isActive)) {
      throw new UnauthorizedException(
        'This organisation is inactive. Access has been suspended.',
      );
    }

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      orgId: user.orgId,
      phoneLoginEnabled: phoneLoginEnabled(user),
    };
  }
}
