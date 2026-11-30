import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionIngestionService } from './transaction-ingestion.service';
@Injectable()
export class TransactionPublicationWorker implements OnModuleInit,OnModuleDestroy {
  private readonly logger=new Logger(TransactionPublicationWorker.name);
  private timer?:ReturnType<typeof setTimeout>;private running?:Promise<void>;private stopping=false;
  constructor(private readonly prisma:PrismaService,private readonly ingestion:TransactionIngestionService,private readonly config:ConfigService){}
  onModuleInit(){if(this.config.get('KAFKA_WORKER_ENABLED')==='true')this.schedule();}
  private schedule(){this.timer=setTimeout(()=>{this.running=this.poll().catch(()=>this.logger.warn('Durable publication retry unavailable.')).finally(()=>{if(!this.stopping)this.schedule();});},100);}
  async poll(){const now=new Date();const rows=await this.prisma.transactionIngestion.findMany({where:{status:'ACCEPTED',publishedAt:null,nextPublishAt:{lte:now},OR:[{publishLeaseUntil:null},{publishLeaseUntil:{lt:now}}]},orderBy:{createdAt:'asc'},take:5,select:{id:true}});await Promise.all(rows.map(row=>this.ingestion.publishPending(row.id)));}
  async onModuleDestroy(){this.stopping=true;clearTimeout(this.timer);await this.running;}
}
