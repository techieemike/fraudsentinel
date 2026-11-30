import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { isUUID } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { IngestTransactionDto, TransactionEvent } from './transaction-event';
import { canonicalTransaction, transactionPayloadHash } from './transaction-payload';
export const TRANSACTION_PUBLISHER = Symbol('TRANSACTION_PUBLISHER');
export interface TransactionPublisher { publish(event: TransactionEvent): Promise<void>; }
interface Actor { id:string; orgId:string|null; role?:Role; }
@Injectable()
export class TransactionIngestionService {
  constructor(private readonly prisma:PrismaService,@Inject(TRANSACTION_PUBLISHER) private readonly publisher:TransactionPublisher) {}
  private async authorize(actor:Actor) {
    if(!actor.orgId) throw new ForbiddenException('Transaction ingestion requires a tenant account.');
    const user=await this.prisma.user.findFirst({where:{id:actor.id,orgId:actor.orgId,isActive:true,activationStatus:'ACTIVE',org:{isActive:true}},select:{role:true}});
    if(!user||user.role!==Role.ADMIN||!await this.prisma.permission.findFirst({where:{role:user.role,action:'transactions.ingest',OR:[{orgId:null},{orgId:actor.orgId}]},select:{id:true}})) throw new ForbiddenException('Only an authorised active tenant administrator can ingest transactions.');
    return actor.orgId;
  }
  async ingest(input:IngestTransactionDto,actor:Actor) {
    const orgId=await this.authorize(actor);
    if(!await this.prisma.merchant.findFirst({where:{id:input.merchantId,orgId,isActive:true},select:{id:true}})) throw new NotFoundException('Merchant not found.');
    if(new Date(input.timestamp).getTime()>Date.now()+300000) throw new BadRequestException('Transaction timestamp is too far in the future.');
    const transaction=canonicalTransaction(input),payloadHash=transactionPayloadHash(transaction);
    const identity={orgId,OR:[{eventId:input.eventId},{transactionRef:input.transactionRef}]};
    const same=(row:{payloadHash:string;eventId:string;transactionRef:string})=>{if(row.payloadHash!==payloadHash||row.eventId!==input.eventId||row.transactionRef!==input.transactionRef)throw new ConflictException('An event ID or transaction reference already belongs to a different payload.');return row;};
    let row=await this.prisma.transactionIngestion.findFirst({where:identity});
    if(row) same(row);
    else {
      try {
        row=await this.prisma.$transaction(async tx=>{
          if(await tx.transaction.count({where:{orgId,OR:[{transactionRef:input.transactionRef},{idempotencyKey:input.eventId}]}})) throw new ConflictException('This transaction identity already exists.');
          if(await tx.transactionIngestion.count({where:{orgId,createdAt:{gte:new Date(Date.now()-60000)}}})>=1500) throw new BadRequestException('Tenant ingestion rate limit reached. Reduce the producer rate.');
          const created=await tx.transactionIngestion.create({data:{orgId,merchantId:input.merchantId,actorId:actor.id,eventId:input.eventId,transactionRef:input.transactionRef,payload:transaction as unknown as Prisma.InputJsonValue,payloadHash}});
          await tx.auditLog.create({data:{orgId,userId:actor.id,action:'TRANSACTION_ACCEPTED',entity:'TransactionIngestion',entityId:created.id,metadata:{eventId:input.eventId,synthetic:input.synthetic===true}}});
          return created;
        });
      } catch(error) {
        if((error as {code?:string}).code!=='P2002') throw error;
        row=await this.prisma.transactionIngestion.findFirst({where:identity});if(!row)throw error;same(row);
      }
    }
    // PostgreSQL is the durable acceptance boundary. Publication is recovered
    // by the leased 100ms publication worker instead of blocking the 202 path
    // on a Kafka acknowledgement. Broker outages leave the row for bounded
    // retry, and explicit user-initiated retries still publish immediately.
    return {eventId:row.eventId,status:row.status};
  }
  async publishPending(id:string) {
    const owner=randomUUID(),now=new Date();
    const claim=await this.prisma.transactionIngestion.updateMany({where:{id,status:'ACCEPTED',publishedAt:null,nextPublishAt:{lte:now},OR:[{publishLeaseUntil:null},{publishLeaseUntil:{lt:now}}]},data:{publishOwner:owner,publishLeaseUntil:new Date(Date.now()+30000),publishAttempts:{increment:1}}});
    if(!claim.count)return false;
    const row=await this.prisma.transactionIngestion.findUniqueOrThrow({where:{id}});
    try {
      const actorId=row.actorId??(await this.prisma.simulationRun.findFirstOrThrow({where:{id:row.simulationRunId!,orgId:row.orgId},select:{requestedById:true}})).requestedById;
      await this.publisher.publish({type:'transaction.received',version:1,orgId:row.orgId,actorId,transaction:row.payload as unknown as IngestTransactionDto});
      await this.prisma.transactionIngestion.updateMany({where:{id,publishOwner:owner},data:{publishedAt:new Date(),publishOwner:null,publishLeaseUntil:null}});
      return true;
    } catch {
      await this.prisma.transactionIngestion.updateMany({where:{id,publishOwner:owner,status:'ACCEPTED'},data:{publishOwner:null,publishLeaseUntil:null,errorCode:'PUBLISH_UNAVAILABLE',nextPublishAt:new Date(Date.now()+Math.min(30000,250*2**Math.min(row.publishAttempts,7)))}});
      return false;
    }
  }
  async status(eventId:string,actor:Actor) {
    if(!actor.orgId)throw new ForbiddenException();if(!isUUID(eventId))throw new BadRequestException('Invalid event ID.');
    const row=await this.prisma.transactionIngestion.findFirst({where:{orgId:actor.orgId,eventId,...(actor.role===Role.MERCHANT_OWNER?{merchant:{ownerships:{some:{orgId:actor.orgId,userId:actor.id}}}}:{})},select:{id:true,eventId:true,transactionRef:true,status:true,transactionId:true,attempts:true,errorCode:true,createdAt:true,processingStartedAt:true,scoredAt:true,failedAt:true}});
    if(!row)throw new NotFoundException('Processing event not found.');return row;
  }
  async retry(eventId:string,actor:Actor) {
    const orgId=await this.authorize(actor);await this.status(eventId,actor);
    const result=await this.prisma.$transaction(async tx=>{
      const changed=await tx.transactionIngestion.updateMany({where:{orgId,eventId,status:'FAILED'},data:{status:'ACCEPTED',failedAt:null,errorCode:null,publishedAt:null,publishOwner:null,publishLeaseUntil:null,nextPublishAt:new Date()}});
      if(!changed.count)throw new ConflictException('Only failed transactions may be retried.');
      await tx.auditLog.create({data:{orgId,userId:actor.id,action:'TRANSACTION_RETRY_REQUESTED',entity:'TransactionIngestion',metadata:{eventId}}});
      return tx.transactionIngestion.findFirstOrThrow({where:{orgId,eventId}});
    });
    await this.publishPending(result.id).catch(()=>undefined);return {eventId,status:'ACCEPTED'};
  }
}
