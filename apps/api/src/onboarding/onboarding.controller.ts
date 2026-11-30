import { Body, Controller, Get, Header, HttpCode, HttpException, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { IsEmail, IsEnum, IsIn, IsInt, IsString, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import type { Request } from 'express';
import { createHash } from 'node:crypto';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { RedisService } from '../redis/redis.service';
import { InvitationActor, InvitationService } from './invitation.service';
import { ContactVerificationService } from './contact-verification.service';
import { ApplicationService } from './application.service';

class TokenDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token!: string;
}

class RegisterDto extends TokenDto {
  @IsString()
  @Length(2, 100)
  name!: string;

  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @Matches(/^\+[1-9]\d{1,14}$/)
  phone!: string;

  @IsString()
  @Length(16, 128)
  password!: string;
}

class ContactDto {
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  session!: string;

  @IsIn(['EMAIL', 'SMS'])
  channel!: 'EMAIL' | 'SMS';
}

class VerifyContactDto extends ContactDto {
  @Matches(/^\d{6}$/)
  code!: string;
}

class CreateInvitationDto {
  @ValidateIf((_, value) => value !== undefined) @IsString() @MaxLength(100) orgId?: string;
  @ValidateIf((_, value) => value !== undefined) @IsString() @Length(2, 100) name?: string;
  @ValidateIf((_, value) => value !== undefined) @Matches(/^\+[1-9]\d{1,14}$/) phone?: string;
  @ValidateIf((_, value) => value !== undefined) @IsString() @MaxLength(500) description?: string;
  @IsEnum(Role)
  role!: Role;

  @IsIn(['INDIVIDUAL', 'TEAM'])
  kind!: 'INDIVIDUAL' | 'TEAM';

  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(168)
  hours?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(10000)
  capacity?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsEmail()
  @MaxLength(254)
  email?: string;
}
class RegistrationSessionDto { @Matches(/^[A-Za-z0-9_-]{43}$/) session!: string; }
class RegistrationMfaDto extends RegistrationSessionDto { @Matches(/^\d{6}$/) code!: string; }
class DecisionDto { @IsIn(['APPROVED','REJECTED']) decision!: 'APPROVED' | 'REJECTED'; @ValidateIf((_, value) => value !== undefined) @IsString() @MaxLength(1000) note?: string; }

@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly invitations: InvitationService, private readonly redis: RedisService,
    private readonly contacts: ContactVerificationService, private readonly applications: ApplicationService) {}

  @Get('invitations') @UseGuards(JwtAuthGuard) @Header('Cache-Control', 'no-store')
  list(@Req() req: Request & { user: InvitationActor }) { return this.invitations.list(req.user, this.page(req)); }

  @Get('applications') @UseGuards(JwtAuthGuard) @Header('Cache-Control', 'no-store')
  listApplications(@Req() req: Request & { user: InvitationActor }) { return this.applications.list(req.user, String(req.query.state ?? 'PENDING'), this.page(req)); }

  @Post('applications/:id/decision') @UseGuards(JwtAuthGuard) @Header('Cache-Control', 'no-store')
  decision(@Param('id') id: string, @Body() input: DecisionDto, @Req() req: Request & { user: InvitationActor }) { return this.applications.decide(id, input.decision, req.user, input.note); }

  @Post('status') @HttpCode(200) @Header('Cache-Control', 'no-store')
  registrationStatus(@Body() input: RegistrationSessionDto) { return this.applications.status(input.session); }

  @Post('mfa/setup') @HttpCode(200) @Header('Cache-Control', 'no-store')
  async setupMfa(@Body() input: RegistrationSessionDto, @Req() req: Request) { await this.rateLimit('mfa-setup', req, 30); return this.applications.setup(input.session); }

  @Post('mfa/confirm') @HttpCode(200) @Header('Cache-Control', 'no-store')
  async confirmMfa(@Body() input: RegistrationMfaDto, @Req() req: Request) { await this.rateLimit('mfa-confirm', req, 30); return this.applications.submit(input.session, input.code); }

  private page(req: Request) { const value = Number(req.query.page ?? 1); if (!Number.isInteger(value) || value < 1 || value > 100000) throw new HttpException('Invalid page.', 400); return value; }

  @Post('invitations')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  issue(@Body() dto: CreateInvitationDto, @Req() req: Request & { user: InvitationActor }) {
    if (Object.keys(req.query ?? {}).length) throw new HttpException('Invitation scope must not be supplied in query parameters.', 400);
    return this.invitations.issueMember(req.user, dto);
  }

  @Get('invitations/:id')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  status(@Param('id') id: string, @Req() req: Request & { user: InvitationActor }) {
    return this.invitations.status(id, req.user);
  }

  @Post('invitations/:id/revoke')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  revoke(@Param('id') id: string, @Req() req: Request & { user: InvitationActor }) {
    return this.invitations.revokeMember(id, req.user);
  }

  @Post('inspect')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  async inspect(@Body() dto: TokenDto, @Req() req: Request) {
    await this.rateLimit('inspect', req, 60);
    return this.invitations.inspect(dto.token);
  }

  @Post('register')
  @Header('Cache-Control', 'no-store')
  async register(@Body() dto: RegisterDto, @Req() req: Request) {
    await this.rateLimit('register', req, 25);
    return this.invitations.register(dto);
  }

  @Post('contact/request')
  @Header('Cache-Control', 'no-store')
  @HttpCode(202)
  async requestContact(@Body() dto: ContactDto, @Req() req: Request) {
    await this.rateLimit('contact-request', req, 20);
    return this.contacts.request(dto.session, dto.channel);
  }

  @Post('contact/verify')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  async verifyContact(@Body() dto: VerifyContactDto, @Req() req: Request) {
    await this.rateLimit('contact-verify', req, 60);
    return this.contacts.verify(dto.session, dto.channel, dto.code);
  }

  private async rateLimit(action: string, req: Request, limit: number) {
    const fingerprint = createHash('sha256').update(req.ip ?? req.socket.remoteAddress ?? 'unknown').digest('hex');
    const count = await this.redis.getClient().eval(
      "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]); end; return n",
      1, `onboarding:${action}:${fingerprint}`, 60,
    );
    if (Number(count) > limit) throw new HttpException('Too many onboarding requests. Try again shortly.', 429);
  }
}
