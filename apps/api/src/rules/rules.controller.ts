import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { Permissions } from '../auth/permissions/permissions.decorator';
import { CreateRuleDto, ListRulesDto, TestRuleDto, UpdateRuleDto } from './dto/rule.dto';
import { RulesService } from './rules.service';

interface AuthenticatedRequest extends Request {
  user: { id: string; role: Role; orgId: string | null };
}

@Controller('rules')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class RulesController {
  constructor(private readonly rules: RulesService) {}

  @Get()
  @Permissions('rules.read')
  list(@Query() query: ListRulesDto, @Req() request: AuthenticatedRequest) {
    return this.rules.list(query, request.user);
  }

  @Post()
  @Permissions('rules.manage')
  @HttpCode(HttpStatus.CREATED)
  create(@Body() body: CreateRuleDto, @Req() request: AuthenticatedRequest) {
    return this.rules.create(body, request.user);
  }

  @Post('test')
  @Permissions('rules.test')
  @HttpCode(HttpStatus.OK)
  test(@Body() body: TestRuleDto, @Req() request: AuthenticatedRequest) {
    return this.rules.test(body, request.user);
  }

  @Patch(':id')
  @Permissions('rules.manage')
  update(@Param('id') id: string, @Body() body: UpdateRuleDto, @Req() request: AuthenticatedRequest) {
    return this.rules.update(id, body, request.user);
  }
}
