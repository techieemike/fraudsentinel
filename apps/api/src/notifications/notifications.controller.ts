import { Controller, Get, Patch, Param, Query, Req, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { NotificationsService } from './notifications.service';
export class NotificationQuery {
  @IsOptional() @Type(()=>Number) @IsInt() @Min(1) page:number=1;
  @IsOptional() @Type(()=>Number) @IsInt() @Min(1) @Max(100) pageSize:number=25;
  @IsOptional() @IsIn(['NORMAL','HIGH','URGENT']) priority?:'NORMAL'|'HIGH'|'URGENT';
  @IsOptional() @IsIn(['CRITICAL_PREDICTION','HIGH_PREDICTION','ESCALATION_CREATED','ESCALATION_DECIDED']) type?:string;
  @IsOptional() @IsIn(['true','false']) unread?:string;
}
interface Request {user:{id:string;orgId:string|null;role:Role}}
@Controller('notifications') @UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(private readonly service:NotificationsService){}
  @Get() list(@Query() query:NotificationQuery,@Req() request:Request){return this.service.list(query,request.user);}
  @Patch('read-all') all(@Req() request:Request){return this.service.read(undefined,request.user);}
  @Patch(':id/read') read(@Param('id') id:string,@Req() request:Request){return this.service.read(id,request.user);}
}
