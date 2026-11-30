
import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { normalizeIdentifier, phoneLoginEnabled } from './login-identifier';
import { MfaService } from './mfa.service';

interface LoginInput {
  email?: string;
  identifier?: string;
  password: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly mfa: MfaService,
  ) {}

  async login(input: LoginInput, ip = 'unknown') {
    const identity = normalizeIdentifier(input.identifier ?? input.email);
    const invalid = () => new UnauthorizedException('Invalid email or phone number or password.');
    if (!identity || (input.identifier !== undefined && input.email !== undefined)) throw invalid();
    // Next.js is the API's network peer; scope this limiter to the identifier
    // rather than locking out every tenant sharing the frontend's upstream IP.
    await this.mfa.limit('password-source-identity', ip + ':' + ('email' in identity ? identity.email : identity.phone), 20);
    await this.mfa.limit('password-identity', 'email' in identity ? identity.email : identity.phone, 15);

    const users = await this.prisma.user.findMany({
      where: 'email' in identity ? { email: { equals: identity.email, mode: 'insensitive' } } : {
        phone: identity.phone, phoneVerifiedNumber: identity.phone, phoneVerifiedAt: { not: null },
      },
      take: 2,
    });

    if (users.length !== 1) {
      throw invalid();
    }

    const user = users[0];

    if (!user.isActive || user.activationStatus === 'PENDING_ACTIVATION') {
      throw invalid();
    }

    const passwordIsValid = await argon2.verify(
      user.password,
      input.password,
    );

    if (!passwordIsValid) {
      throw invalid();
    }

    if (user.orgId !== null) {
      const organization = await this.prisma.organization.findUnique({
        where: { id: user.orgId },
        select: {
          isActive: true,
        },
      });

      if (!organization || !organization.isActive) {
        throw invalid();
      }
    }

    return this.mfa.begin(user.id, user.authVersion);
  }

  async completeMfa(challenge: string, code: string, recovery = false) {
    const proof = await this.mfa.complete(challenge, code, recovery);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: proof.userId }, include: { org: { select: { isActive: true } } } });
    const credential = await this.prisma.mfaCredential.findFirst({ where: { id: proof.credentialId, userId: user.id, revokedAt: null, enabledAt: { not: null } } });
    if (!credential || !user.isActive || user.activationStatus !== 'ACTIVE' || user.authVersion !== proof.version || user.orgId && !user.org?.isActive) throw new UnauthorizedException('Sign in again.');
    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role,
      orgId: user.orgId,
      authVersion: user.authVersion ?? 0,
      mfa: true,
      mfaCredentialId: credential.id,
    });

    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: '15m',
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        orgId: user.orgId,
        phoneLoginEnabled: phoneLoginEnabled(user),
      },
    };
  }
}
