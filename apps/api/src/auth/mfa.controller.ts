import { Body, Controller, Get, Header, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, Length, Matches } from 'class-validator';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { MfaService } from './mfa.service';
import { MfaRecoveryService } from './mfa-recovery.service';
import { JwtAuthGuard } from './jwt-auth/jwt-auth.guard';
import { Role } from '@prisma/client';

class ChallengeDto { @Matches(/^[A-Za-z0-9_-]{43}$/) challenge!: string; }
class CodeDto extends ChallengeDto {
  @IsString() @Length(6, 80) code!: string;
  @IsOptional() @IsBoolean() recovery?: boolean;
}
class ResetRequestDto extends ChallengeDto { @IsString() @Length(20,1000) reason!: string; }
class ResetDecisionDto { @Matches(/^\d{6}$/) code!: string; @IsBoolean() approved!: boolean; @IsString() @Length(30,1000) evidence!: string; }
@Controller('auth/mfa')
export class MfaController {
  constructor(private readonly auth: AuthService, private readonly mfa: MfaService, private readonly recovery: MfaRecoveryService) {}
  @Post('reset/request') @HttpCode(200) @Header('Cache-Control', 'no-store')
  requestReset(@Body() input: ResetRequestDto) { return this.recovery.request(input.challenge, input.reason); }
  @Get('reset/requests') @UseGuards(JwtAuthGuard) @Header('Cache-Control', 'no-store')
  requests(@Req() req: Request & { user: { id: string; orgId: string | null; role: Role } }) { return this.recovery.list(req.user); }
  @Post('reset/:id/decision') @UseGuards(JwtAuthGuard) @Header('Cache-Control', 'no-store')
  resetDecision(@Param('id') id: string, @Body() input: ResetDecisionDto, @Req() req: Request & { user: { id: string; orgId: string | null; role: Role } }) { return this.recovery.decide(id, req.user, input.code, input.approved, input.evidence); }
  @Post('setup') @HttpCode(200) @Header('Cache-Control', 'no-store')
  async setup(@Body() input: ChallengeDto, @Req() req: Request) {
    return this.mfa.setup(input.challenge);
  }
  @Post('enroll') @HttpCode(200) @Header('Cache-Control', 'no-store')
  enroll(@Body() input: CodeDto) { return this.mfa.enroll(input.challenge, input.code); }
  @Post('verify') @HttpCode(200) @Header('Cache-Control', 'no-store')
  verify(@Body() input: CodeDto) { return this.auth.completeMfa(input.challenge, input.code, input.recovery === true); }
}
