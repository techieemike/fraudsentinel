import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth/jwt-auth.guard';
import type { Request } from 'express';

class LoginDto {
  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(254)
  identifier?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;
}

interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: string;
  orgId: string | null;
  phoneLoginEnabled: boolean;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() input: LoginDto, @Req() request?: Request) {
    return this.authService.login(input, request?.ip ?? request?.socket?.remoteAddress ?? 'unknown');
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  getProfile(@Req() request: { user: AuthenticatedUser }) {
    return {
      user: request.user,
    };
  }
}
