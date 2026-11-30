import { Body, Controller, Header, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { IsString, Length, Matches } from 'class-validator';
import type { Request } from 'express';
import { JwtAuthGuard } from './jwt-auth/jwt-auth.guard';
import { PhoneVerificationService } from './phone-verification.service';

class RequestPhoneDto {
  @Matches(/^\+[1-9]\d{1,14}$/) phone!: string;
  @IsString() @Length(1, 128) password!: string;
}
class ConfirmPhoneDto { @Matches(/^\d{6}$/) code!: string; }

@Controller('auth/phone')
@UseGuards(JwtAuthGuard)
export class PhoneVerificationController {
  constructor(private readonly phones: PhoneVerificationService) {}
  @Post('request') @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  request(@Body() input: RequestPhoneDto, @Req() req: Request & { user: { id: string } }) {
    return this.phones.request(req.user.id, input.phone, input.password, req.ip ?? req.socket.remoteAddress ?? 'unknown');
  }
  @Post('confirm') @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  confirm(@Body() input: ConfirmPhoneDto, @Req() req: Request & { user: { id: string } }) {
    return this.phones.confirm(req.user.id, input.code, req.ip ?? req.socket.remoteAddress ?? 'unknown');
  }
}
