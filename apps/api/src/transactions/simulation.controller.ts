import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsNumber, IsOptional, IsString, Max, Min, ValidateNested } from 'class-validator';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { SimulationService } from './simulation.service';
class Mix {
  @IsInt() @Min(0) @Max(100) LOW:number=85;
  @IsInt() @Min(0) @Max(100) MEDIUM:number=10;
  @IsInt() @Min(0) @Max(100) HIGH:number=4;
  @IsInt() @Min(0) @Max(100) CRITICAL:number=1;
}
class ChannelMixInput {
  @IsInt() @Min(0) @Max(100) 'Mobile Money':number=45;
  @IsInt() @Min(0) @Max(100) Card:number=25;
  @IsInt() @Min(0) @Max(100) 'Bank Transfer':number=20;
  @IsInt() @Min(0) @Max(100) USSD:number=10;
}
class StartSimulation {
  @IsOptional() @IsString() orgId?:string;
  @IsNumber() @Min(.1) @Max(10) rate:number=1;
  @ValidateNested() @Type(()=>Mix) scenarioMix:Mix=new Mix();
  @IsOptional() @ValidateNested() @Type(()=>ChannelMixInput) channelMix?:ChannelMixInput;
}
interface Request {user:{id:string;orgId:string|null;role:Role}}
@Controller('simulations') @UseGuards(JwtAuthGuard)
export class SimulationController {
  constructor(private readonly service:SimulationService){}
  @Get() status(@Query('orgId') orgId:string|undefined,@Req() req:Request){return this.service.snapshot(req.user,orgId);}
  @Post() start(@Body() input:StartSimulation,@Req() req:Request){return this.service.start(input,req.user);}
  @Post(':id/:action') control(@Param('id') id:string,@Param('action') action:string,@Query('orgId') orgId:string|undefined,@Req() req:Request){
    if(!['pause','resume','stop'].includes(action))throw new BadRequestException('Invalid action');
    return this.service.control(id,action as 'pause'|'resume'|'stop',req.user,orgId);
  }
}
