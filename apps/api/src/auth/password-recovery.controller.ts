import { Body, Controller, Header, HttpCode, Post, Req } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Length, Matches, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { PasswordRecoveryService } from './password-recovery.service';

class ForgotDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

class ResetDto {
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token!: string;

  @IsString()
  @Length(16, 128)
  password!: string;
}

@Controller('auth')
export class PasswordRecoveryController {
  constructor(private readonly recovery: PasswordRecoveryService) {}

  @Post('forgot-password')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  forgot(@Body() dto: ForgotDto, @Req() req: Request) {
    return this.recovery.forgot(dto.email, req.ip ?? req.socket.remoteAddress ?? 'unknown');
  }

  @Post('reset-password')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  reset(@Body() dto: ResetDto, @Req() req: Request) {
    return this.recovery.reset(dto.token, dto.password, req.ip ?? req.socket.remoteAddress ?? 'unknown');
  }
}
