import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InAppPriority, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { IN_APP_EVENT } from './notification-events';
@Injectable()
export class NotificationWorker implements OnModuleInit,OnModuleDestroy {
  private timer?:ReturnType<typeof setTimeout>;private running?:Promise<unknown>;private stopping=false;
  private logger=new Logger(NotificationWorker.name);
  constructor(private readonly prisma:PrismaService,private readonly config:ConfigService){}
  onModuleInit(){if(this.config.get('IN_APP_NOTIFICATIONS_ENABLED')!=='false')this.schedule();}
  private schedule(){this.timer=setTimeout(()=>{this.running=this.deliverNext().catch(()=>this.logger.warn('In-app outbox processing unavailable.')).finally(()=>{if(!this.stopping)this.schedule();});},500);}
  async onModuleDestroy(){this.stopping=true;clearTimeout(this.timer);await this.running;}
  async deliverNext(){
    const candidate=await this.prisma.alertOutbox.findFirst({where:{eventType:IN_APP_EVENT,status:'PENDING',availableAt:{lte:new Date()}},orderBy:[{availableAt:'asc'},{id:'asc'}]});
    if(!candidate)return false;
    const scope={id:candidate.id,orgId:candidate.orgId,status:'PENDING' as const,attempts:candidate.attempts};
    try{return await this.prisma.$transaction(async tx=>{
      const claimed=await tx.alertOutbox.updateMany({where:scope,data:{status:'COMPLETED',attempts:{increment:1},processedAt:new Date(),lastError:null}});if(!claimed.count)return false;
      const event=candidate.payload as {type:string;eventKey:string;escalationId?:string;recipientId?:string};
      if(!event||typeof event.eventKey!=='string'||!['CRITICAL_PREDICTION','HIGH_PREDICTION','ESCALATION_CREATED','ESCALATION_DECIDED'].includes(event.type))throw new Error('Invalid in-app event');
      const transaction=await tx.transaction.findFirstOrThrow({where:{id:candidate.aggregateId,orgId:candidate.orgId},select:{id:true,transactionRef:true,riskLevel:true,riskScore:true,transactionTimestamp:true}});
      const escalation=event.escalationId?await tx.escalation.findFirstOrThrow({where:{id:event.escalationId,orgId:candidate.orgId,transactionId:transaction.id},select:{createdById:true,reason:true,status:true,createdBy:{select:{name:true}}}}):null;
      const decision=event.type==='ESCALATION_DECIDED';
      if(event.type==='CRITICAL_PREDICTION'&&transaction.riskLevel!=='CRITICAL'||event.type==='HIGH_PREDICTION'&&transaction.riskLevel!=='HIGH')throw new Error('Prediction risk mismatch');
      if((decision||event.type==='ESCALATION_CREATED')&&!escalation)throw new Error('Missing escalation');
      if(event.type==='ESCALATION_CREATED'&&!['HIGH','CRITICAL'].includes(transaction.riskLevel??''))return true;
      const role=decision||event.type==='HIGH_PREDICTION'?Role.ANALYST:Role.ADMIN;
      const users=await tx.user.findMany({where:{orgId:candidate.orgId,role,isActive:true,activationStatus:'ACTIVE',org:{isActive:true},...(decision?{id:escalation!.createdById}:{})},select:{id:true}});
      const priority:InAppPriority=decision?'NORMAL':transaction.riskLevel==='CRITICAL'?'URGENT':'HIGH';
      const message=decision?`${transaction.transactionRef}: escalation ${escalation!.status.toLowerCase()}.`:
        event.type==='ESCALATION_CREATED'?`${transaction.transactionRef}: ${escalation!.createdBy.name} escalated this ${transaction.riskLevel} review. Reason: ${(escalation!.reason??'').slice(0,1000)}`:
        `${transaction.transactionRef}: ${transaction.riskLevel} model prediction (${transaction.riskScore}/100) at ${transaction.transactionTimestamp.toISOString()}. Investigation required.`;
      const created=await tx.inAppNotification.createMany({skipDuplicates:true,data:users.map(user=>({orgId:candidate.orgId,recipientId:user.id,eventKey:event.eventKey,type:event.type,priority,transactionId:transaction.id,escalationId:event.escalationId??null,message}))});
      await tx.auditLog.create({data:{orgId:candidate.orgId,action:'IN_APP_NOTIFICATIONS_PERSISTED',entity:'AlertOutbox',entityId:candidate.id,metadata:{eventKey:event.eventKey,type:event.type,recipientCount:created.count}}});return true;
    });}catch{
      await this.prisma.alertOutbox.updateMany({where:scope,data:{attempts:{increment:1},status:candidate.attempts>=4?'FAILED':'PENDING',availableAt:new Date(Date.now()+Math.min(30000,500*2**candidate.attempts)),lastError:'In-app event processing failed.'}});return false;
    }
  }
}
