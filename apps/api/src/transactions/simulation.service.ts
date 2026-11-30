import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { canonicalTransaction, transactionPayloadHash } from './transaction-payload';
import { generateSynthetic } from './simulation-generator';
import {
  ChannelMix,
  CORE_CHANNEL_KEYS,
  resolveChannelMix,
  resolveScenarioMix,
  ScenarioMix,
} from './simulation-config';
import { processingActor } from './processing-actor';
interface Actor {id:string;orgId:string|null;role:Role}
export interface ChannelCounters {channel:string;generated:number;accepted:number;published:number;scored:number;pending:number;failed:number}
@Injectable()
export class SimulationService implements OnModuleInit,OnModuleDestroy {
  private readonly owner=randomUUID();private readonly logger=new Logger(SimulationService.name);
  private timer?:ReturnType<typeof setTimeout>;private running?:Promise<unknown>;private stopping=false;
  constructor(private readonly prisma:PrismaService,private readonly config:ConfigService){}
  private enabled(){return this.config.get('NODE_ENV')!=='production'&&this.config.get('SIMULATOR_ENABLED')==='true';}
  private disabledReason(){if(this.config.get('NODE_ENV')==='production')return 'Synthetic simulation is disabled in production.';if(this.config.get('SIMULATOR_ENABLED')!=='true')return 'SIMULATOR_ENABLED is not true in this environment.';return null;}
  onModuleInit(){if(this.enabled()&&this.config.get('SIMULATOR_WORKER_ENABLED')!=='false')this.schedule();}
  private schedule(delay=50){this.timer=setTimeout(()=>{const started=performance.now();this.running=this.tick().catch(()=>this.logger.warn('Synthetic generator unavailable.')).finally(()=>{if(!this.stopping)this.schedule(Math.max(10,50-(performance.now()-started)));});},delay);}
  async onModuleDestroy(){this.stopping=true;clearTimeout(this.timer);await this.running;}
  private async scope(actor:Actor,selected?:string){
    if(![Role.ADMIN,Role.SUPER_ADMIN].includes(actor.role as 'ADMIN'|'SUPER_ADMIN'))throw new ForbiddenException('Simulator controls require administrator access.');
    if(actor.role===Role.ADMIN&&selected&&selected!==actor.orgId)throw new ForbiddenException('Cannot control another tenant.');
    const orgId=actor.role===Role.SUPER_ADMIN?selected:actor.orgId;
    if(!orgId)throw new BadRequestException('Select one organisation for simulation.');
    const user=await this.prisma.user.findFirst({where:{id:actor.id,role:actor.role,orgId:actor.role===Role.ADMIN?orgId:null,isActive:true,activationStatus:'ACTIVE'},select:{id:true}});
    if(!user)throw new ForbiddenException();
    if(!await this.prisma.organization.findFirst({where:{id:orgId,isActive:true},select:{id:true}}))throw new NotFoundException('Active organisation not found.');
    return orgId;
  }
  private mixes(scenarioMix:unknown,channelMix:unknown):{scenarioMix:ScenarioMix;channelMix:ChannelMix}{
    try{return {scenarioMix:resolveScenarioMix(scenarioMix),channelMix:resolveChannelMix(channelMix)};}
    catch(error){throw new BadRequestException(error instanceof Error?error.message:'Invalid simulation distribution.');}
  }
  async start(input:{orgId?:string;rate:number;scenarioMix:unknown;channelMix?:unknown},actor:Actor){
    if(!this.enabled())throw new ForbiddenException('Synthetic simulation is disabled in this environment.');
    const orgId=await this.scope(actor,input.orgId);
    const mixes=this.mixes(input.scenarioMix,input.channelMix);
    if(!Number.isFinite(input.rate)||input.rate<.1||input.rate>10)throw new BadRequestException('Rate must be 0.1–10 TPS.');
    if(!await this.prisma.merchant.findFirst({where:{orgId,isActive:true},select:{id:true}}))throw new ConflictException('An active merchant is required.');
    try{return await this.prisma.$transaction(async tx=>{
      const run=await tx.simulationRun.create({data:{orgId,requestedById:actor.id,rate:input.rate,scenarioMix:mixes.scenarioMix,channelMix:mixes.channelMix}});
      await tx.auditLog.create({data:{orgId,userId:actor.id,action:'SIMULATION_STARTED',entity:'SimulationRun',entityId:run.id,metadata:{rate:input.rate,synthetic:true,scenarioMix:mixes.scenarioMix,channelMix:mixes.channelMix}}});return run;
    });}catch(error){if((error as {code?:string}).code==='P2002')throw new ConflictException('This organisation already has a running or paused simulation.');throw error;}
  }
  async control(id:string,action:'pause'|'resume'|'stop',actor:Actor,selected?:string){
    if(!this.enabled())throw new ForbiddenException('Synthetic simulation is disabled.');
    const orgId=await this.scope(actor,selected);
    return this.prisma.$transaction(async tx=>{
      const run=await tx.simulationRun.findFirst({where:{id,orgId}});if(!run)throw new NotFoundException('Simulation not found.');
      const allowed=action==='pause'?['RUNNING']:action==='resume'?['PAUSED']:['RUNNING','PAUSED'];
      if(!allowed.includes(run.status))throw new ConflictException('Invalid simulation state transition.');
      const changed=await tx.simulationRun.updateMany({where:{id,orgId,status:run.status},data:{status:action==='pause'?'PAUSED':action==='resume'?'RUNNING':'STOPPED',nextAt:new Date(),leaseOwner:null,leaseUntil:null,...(action==='stop'?{stoppedAt:new Date()}:{})}});
      if(!changed.count)throw new ConflictException('Simulation state changed; refresh.');
      await tx.auditLog.create({data:{orgId,userId:actor.id,action:'SIMULATION_'+action.toUpperCase(),entity:'SimulationRun',entityId:id}});
      return this.snapshot(actor,orgId,tx);
    });
  }
  private async channelCounters(tx:Prisma.TransactionClient,orgId:string,runId:string){
    const counters=await Promise.all(CORE_CHANNEL_KEYS.map(async channel=>{
      const payload:Prisma.JsonFilter={path:['paymentChannel'],equals:channel};
      const [counts,published]=await Promise.all([
        tx.transactionIngestion.groupBy({by:['status'],where:{orgId,simulationRunId:runId,payload},_count:{_all:true}}),
        tx.transactionIngestion.count({where:{orgId,simulationRunId:runId,payload,publishedAt:{not:null}}}),
      ]);
      const states=Object.fromEntries(counts.map(row=>[row.status,row._count._all])) as Record<string,number>;
      const generated=counts.reduce((sum,row)=>sum+row._count._all,0);
      return {channel,generated,accepted:generated,published,scored:states.SCORED??0,pending:(states.ACCEPTED??0)+(states.PROCESSING??0),failed:states.FAILED??0};
    }));
    return counters;
  }
  async snapshot(actor:Actor,selected?:string,db?:Prisma.TransactionClient){
    const orgId=await this.scope(actor,selected);
    const read=async(tx:Prisma.TransactionClient)=>{
    const run=await tx.simulationRun.findFirst({where:{orgId},orderBy:[{createdAt:'desc'},{id:'desc'}]});
    if(!run)return {enabled:this.enabled(),disabledReason:this.disabledReason(),run:null};
    const counts=await tx.transactionIngestion.groupBy({by:['status'],where:{orgId,simulationRunId:run.id},_count:{_all:true}});
    const scenarios=await tx.transactionIngestion.groupBy({by:['syntheticScenario','syntheticGroundTruthFraud'],where:{orgId,simulationRunId:run.id},_count:{_all:true}});
    const published=await tx.transactionIngestion.count({where:{orgId,simulationRunId:run.id,publishedAt:{not:null}}});
    const states=Object.fromEntries(counts.map(row=>[row.status,row._count._all])) as Record<string,number>;
    const totals={generated:run.generated,accepted:counts.reduce((n,row)=>n+row._count._all,0),published,scored:states.SCORED??0,failed:states.FAILED??0,pending:(states.ACCEPTED??0)+(states.PROCESSING??0)};
    const byChannel=await this.channelCounters(tx,orgId,run.id);
    const unknown:ChannelCounters={channel:'Unknown / unclassified',...Object.fromEntries(Object.keys(totals).map(key=>[key,Math.max(0,(totals as unknown as Record<string,number>)[key]-byChannel.reduce((sum,row)=>sum+(row as unknown as Record<string,number>)[key],0))]))} as ChannelCounters;
    const channels=unknown.generated>0?[...byChannel,unknown]:byChannel;
    const persistedMix=run.channelMix&&typeof run.channelMix==='object'&&!Array.isArray(run.channelMix)?run.channelMix as ChannelMix:null;
    return {enabled:this.enabled(),disabledReason:this.disabledReason(),run:{id:run.id,status:run.status,rate:run.rate,scenarioMix:run.scenarioMix,channelMix:persistedMix,channels,createdAt:run.createdAt,lastError:run.lastError,...totals,scenarios}};
    };
    return db?read(db):this.prisma.$transaction(read,{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  }
  async tick(){
    if(!this.enabled())return;
    const now=new Date();const runs=await this.prisma.simulationRun.findMany({where:{status:'RUNNING',nextAt:{lte:now},OR:[{leaseOwner:this.owner},{leaseUntil:null},{leaseUntil:{lt:now}}]},orderBy:{nextAt:'asc'},take:5,select:{id:true,orgId:true}});
    for(const candidate of runs){
      const claim=await this.prisma.simulationRun.updateMany({where:{id:candidate.id,status:'RUNNING',OR:[{leaseOwner:this.owner},{leaseUntil:null},{leaseUntil:{lt:now}}]},data:{leaseOwner:this.owner,leaseUntil:new Date(Date.now()+10000)}});if(!claim.count)continue;
      await this.prisma.$transaction(async tx=>{
        await tx.$queryRawUnsafe('SELECT id FROM public."SimulationRun" WHERE id=$1 FOR UPDATE',candidate.id);
        const run=await tx.simulationRun.findFirstOrThrow({where:{id:candidate.id,orgId:candidate.orgId}});
        if(run.status!=='RUNNING'||run.leaseOwner!==this.owner)return null;
        const actor=await processingActor(tx,{orgId:run.orgId,actorId:null,simulationRunId:run.id});
        if(!actor){await tx.simulationRun.update({where:{id:run.id},data:{status:'PAUSED',lastError:'INITIATOR_AUTHORIZATION_REVOKED'}});return null;}
        const pending=await tx.transactionIngestion.count({where:{orgId:run.orgId,status:{in:['ACCEPTED','PROCESSING']}}});
        if(pending>=100){await tx.simulationRun.update({where:{id:run.id},data:{lastError:'BACKPRESSURE',nextAt:new Date(Date.now()+1000)}});return null;}
        const merchants=await tx.merchant.findMany({where:{orgId:run.orgId,isActive:true},orderBy:{id:'asc'},take:100,select:{id:true}});
        if(!merchants.length){await tx.simulationRun.update({where:{id:run.id},data:{status:'PAUSED',lastError:'NO_ACTIVE_MERCHANT'}});return null;}
        const generated=generateSynthetic({...run,scenarioMix:run.scenarioMix as ScenarioMix,channelMix:run.channelMix as ChannelMix|null},merchants[run.sequence%merchants.length].id);
        generated.input.timestamp=new Date().toISOString();
        const payload=canonicalTransaction(generated.input);
        const row=await tx.transactionIngestion.create({data:{orgId:run.orgId,actorId:null,merchantId:generated.input.merchantId,simulationRunId:run.id,eventId:generated.input.eventId,transactionRef:generated.input.transactionRef,payload:payload as unknown as Prisma.InputJsonObject,payloadHash:transactionPayloadHash(payload),syntheticScenario:generated.scenario,syntheticGroundTruthFraud:generated.groundTruthFraud}});
        await tx.simulationRun.update({where:{id:run.id},data:{sequence:{increment:1},generated:{increment:1},lastError:null,nextAt:new Date(Math.max(run.nextAt.getTime()+1000/run.rate,Date.now()))}});
        await tx.auditLog.create({data:{orgId:run.orgId,userId:actor.id,action:'TRANSACTION_ACCEPTED',entity:'TransactionIngestion',entityId:row.id,metadata:{eventId:row.eventId,synthetic:true,simulationRunId:run.id,paymentChannel:generated.input.paymentChannel}}});return row;
      });
      // Publication is independently recovered by TransactionPublicationWorker.
      // Generator cadence must not wait for broker acknowledgements.
    }
  }
}
