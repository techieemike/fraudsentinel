import {
  buildSimpleRiskExplanation,
  buildRestrictedRiskExplanation,
} from "@fraudsentinel/xai";
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, RiskLevel, ReviewStatus, Role } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { buildHistoricalComparisons } from './historical-comparisons';
export class LiveQuery {
  @IsOptional() @IsString() @MaxLength(128) orgId?:string;
  @IsOptional() @IsEnum(RiskLevel) riskLevel?:RiskLevel;
  @IsOptional() @IsEnum(ReviewStatus) reviewStatus?:ReviewStatus;
  @IsOptional() @IsString() @MaxLength(128) merchantId?:string;
  @IsOptional() @IsIn(['SYNTHETIC','NON_SYNTHETIC','UNMARKED']) provenance?:string;
  @IsOptional() @IsDateString() from?:string;
  @IsOptional() @IsDateString() to?:string;
  @IsOptional() @Type(()=>Number) @IsInt() @Min(1) page:number=1;
  @IsOptional() @Type(()=>Number) @IsInt() @Min(1) @Max(100) pageSize:number=25;
}
interface Actor {id:string;orgId:string|null;role:Role}
export function provenance(raw:Prisma.JsonValue){const value=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw as Prisma.JsonObject:{};return value.synthetic===true?'SYNTHETIC':value.synthetic===false?'NON_SYNTHETIC':'UNMARKED';}
export function syntheticLabels(raw:Prisma.JsonValue){const value=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw as Prisma.JsonObject:{};return {syntheticScenario:value.synthetic===true&&typeof value.syntheticScenario==='string'&&['LOW','MEDIUM','HIGH','CRITICAL'].includes(value.syntheticScenario)?value.syntheticScenario:null,syntheticGroundTruthFraud:value.synthetic===true&&typeof value.syntheticGroundTruthFraud==='boolean'?value.syntheticGroundTruthFraud:null};}
@Injectable()
export class LiveTransactionsService {
  constructor(private readonly prisma:PrismaService){}
  private monitoringScope(actor:Actor,selected?:string){
    if(actor.role===Role.SUPER_ADMIN)return selected?{orgId:selected}:{};
    if(actor.role!==Role.ADMIN||!actor.orgId)throw new ForbiddenException('Live operations require administrator access.');
    if(selected&&selected!==actor.orgId)throw new ForbiddenException('Cannot monitor another tenant.');return {orgId:actor.orgId};
  }
  async metrics(orgId?:string){
    const where=orgId?{orgId}:{};const since=new Date(Date.now()-60000);
    const [accepted,published,scored,failed,latency,states,retry,delivery,models,modelTimes,processing,explanationsAvailable,explanationsUnavailable]=await Promise.all([
      this.prisma.transactionIngestion.count({where:{...where,createdAt:{gte:since}}}),
      this.prisma.transactionIngestion.count({where:{...where,publishedAt:{gte:since}}}),
      this.prisma.transactionIngestion.count({where:{...where,scoredAt:{gte:since},status:'SCORED'}}),
      this.prisma.auditLog.count({where:{...where,action:'TRANSACTION_PROCESSING_FAILED',createdAt:{gte:since}}}),
      this.prisma.transactionIngestion.aggregate({where:{...where,scoredAt:{gte:since}},_avg:{processingMs:true,inferenceMs:true,explanationMs:true}}),
      this.prisma.transactionIngestion.groupBy({by:['status'],where,_count:{_all:true}}),
      this.prisma.transactionIngestion.aggregate({where:{...where,createdAt:{gte:since},attempts:{gt:1}},_sum:{attempts:true},_count:{_all:true}}),
      this.prisma.alertOutbox.groupBy({by:['status'],where:{...where,eventType:'fraud.in-app.v1'},_count:{_all:true}}),
      this.prisma.transaction.groupBy({by:['modelVersion'],where:{...where,createdAt:{gte:since}},_count:{_all:true}}),
      this.prisma.$queryRaw<Array<{lightgbm:number|null;xgboost:number|null;graphsage:number|null}>>(Prisma.sql`SELECT
        avg(CASE WHEN jsonb_typeof(t.features->'modelInferenceMs'->'lightgbm')='number' THEN (t.features->'modelInferenceMs'->>'lightgbm')::double precision END) lightgbm,
        avg(CASE WHEN jsonb_typeof(t.features->'modelInferenceMs'->'xgboost')='number' THEN (t.features->'modelInferenceMs'->>'xgboost')::double precision END) xgboost,
        avg(CASE WHEN jsonb_typeof(t.features->'modelInferenceMs'->'graphsage')='number' THEN (t.features->'modelInferenceMs'->>'graphsage')::double precision END) graphsage
        FROM "TransactionIngestion" i JOIN "Transaction" t ON t.id=i."transactionId" AND t."orgId"=i."orgId"
        WHERE i."scoredAt">=${since} ${orgId?Prisma.sql`AND i."orgId"=${orgId}`:Prisma.empty}`),
      this.prisma.transactionIngestion.findMany({where:{...where,status:{not:'SCORED'}},orderBy:{createdAt:'desc'},take:25,select:{eventId:true,transactionRef:true,status:true,attempts:true,errorCode:true,createdAt:true}}),
      this.prisma.transaction.count({where:{...where,createdAt:{gte:since},features:{path:['explanationEvidence','status'],equals:'AVAILABLE'}}}),
      this.prisma.transaction.count({where:{...where,createdAt:{gte:since},features:{path:['explanationEvidence','status'],equals:'UNAVAILABLE'}}}),
    ]);
    return {windowSeconds:60,accepted,published,completed:scored,errors:failed,retries:(retry._sum.attempts??0)-retry._count._all,meanProcessingMs:latency._avg.processingMs,meanInferenceHttpMs:latency._avg.inferenceMs,meanExplanationMs:latency._avg.explanationMs,modelInferenceMs:modelTimes[0]??null,processing,explanationsAvailable,explanationsUnavailable,states,delivery,models,source:'persisted processing ledger; trailing60seconds',acceptedPerSecond:accepted/60,publishedPerSecond:published/60,scoredPerSecond:scored/60};
  }
  async snapshot(query:LiveQuery,actor:Actor){
    const scope=this.monitoringScope(actor,query.orgId);
    if(query.from&&query.to&&new Date(query.from)>new Date(query.to))throw new BadRequestException('Invalid time range.');
    const synthetic=query.provenance==='SYNTHETIC'?{rawPayload:{path:['synthetic'],equals:true}}:query.provenance==='NON_SYNTHETIC'?{rawPayload:{path:['synthetic'],equals:false}}:query.provenance==='UNMARKED'?{OR:[{rawPayload:{equals:Prisma.DbNull}},{rawPayload:{path:['synthetic'],equals:Prisma.AnyNull}}]}:{};
    const where:Prisma.TransactionWhereInput={...scope,...synthetic,...(query.riskLevel?{riskLevel:query.riskLevel}:{}),...(query.reviewStatus?{reviewStatus:query.reviewStatus}:{}),...(query.merchantId?{merchantId:query.merchantId}:{}),...(query.from||query.to?{transactionTimestamp:{...(query.from?{gte:new Date(query.from)}:{}),...(query.to?{lte:new Date(query.to)}:{})}}:{})};
    const [rows,total,risk,metrics,pendingInvestigations,pendingEscalations,merchants,activeSimulations]=await Promise.all([
      this.prisma.transaction.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(query.page-1)*query.pageSize,take:query.pageSize,select:{id:true,orgId:true,transactionRef:true,amount:true,currency:true,riskScore:true,riskLevel:true,reviewStatus:true,decision:true,modelVersion:true,aiExplanation:true,transactionTimestamp:true,createdAt:true,merchant:{select:{id:true,name:true}},rawPayload:true}}),
      this.prisma.transaction.count({where}),this.prisma.transaction.groupBy({by:['riskLevel'],where,_count:{_all:true}}),this.metrics(scope.orgId),
      this.prisma.transaction.count({where:{...scope,reviewStatus:{in:['OPEN','IN_PROGRESS']}}}),this.prisma.escalation.count({where:{...scope,status:'PENDING'}}),
      this.prisma.merchant.findMany({where:scope,take:100,orderBy:{name:'asc'},select:{id:true,name:true}}),
      this.prisma.simulationRun.findMany({where:{...scope,status:{in:['RUNNING','PAUSED']}},take:25,orderBy:{createdAt:'desc'},select:{id:true,orgId:true,status:true,rate:true,generated:true,org:{select:{name:true}}}}),
    ]);
    return {data:rows.map(({rawPayload,...row})=>({...row,provenance:provenance(rawPayload),...syntheticLabels(rawPayload)})),pagination:{page:query.page,pageSize:query.pageSize,total},risk,metrics,pendingInvestigations,pendingEscalations,merchants,activeSimulations};
  }
  async explanation(id:string,actor:Actor){
    const allowedRoles: Role[] = [
      Role.ADMIN,
      Role.ANALYST,
      Role.MERCHANT_OWNER,
      Role.VIEWER,
    ];

    if (!actor.orgId || !allowedRoles.includes(actor.role)) {
      throw new ForbiddenException(
        'You are not authorized to access transaction explanations.',
      );
    }
    const row=await this.prisma.transaction.findFirst({where:{id,orgId:actor.orgId,...(actor.role===Role.MERCHANT_OWNER?{merchant:{ownerships:{some:{orgId:actor.orgId!,userId:actor.id}}}}:{})},select:{id:true,orgId:true,merchantId:true,amount:true,currency:true,createdAt:true,transactionTimestamp:true,transactionRef:true,riskScore:true,riskLevel:true,modelVersion:true,aiExplanation:true,features:true,rawPayload:true}});
    if(!row)throw new NotFoundException('Transaction not found.');
    const features=row.features&&typeof row.features==='object'&&!Array.isArray(row.features)?row.features as Prisma.JsonObject:{};
    const safe=Object.fromEntries(['modelProbabilities','ensembleWeights','fallbackReason','inputFeatures','modelInferenceMs','modelInferenceTotalMs','explanationEvidence','graphNeighbors','historicalComparisons'].filter(key=>features[key]!==undefined).map(key=>[key,features[key]]));
    // Read-only context for legacy scores. Never overwrite a scoring snapshot or rescore.
    // Both event time and availability time must precede the scored record.
    if (actor.role !== Role.MERCHANT_OWNER && !safe.historicalComparisons && row.orgId && row.transactionTimestamp && row.createdAt &&
        Number(row.amount)>0 && ['SYNTHETIC','NON_SYNTHETIC'].includes(provenance(row.rawPayload))) {
      const raw=row.rawPayload as Prisma.JsonObject;
      const scopes: [string,Prisma.TransactionWhereInput][]=[['merchant',{merchantId:row.merchantId}]];
      for(const key of ['accountId','deviceId','networkId']) {
        if(typeof raw[key]==='string' && raw[key].length>0) scopes.push([key,{rawPayload:{path:[key],equals:raw[key]}}]);
      }
      const graph=Object.fromEntries(await Promise.all(scopes.map(async([key,scope])=>{
        const history=await this.prisma.transaction.findMany({where:{AND:[
          {orgId:row.orgId,currency:row.currency,id:{not:row.id},transactionTimestamp:{lt:row.transactionTimestamp},createdAt:{lt:row.createdAt},amount:{gt:0}},
          {rawPayload:{path:['synthetic'],equals:raw.synthetic===true}},scope,
        ]},orderBy:[{transactionTimestamp:'desc'},{id:'desc'}],take:5,select:{amount:true}});
        return [key,history.map(item=>item.amount.toString())];
      })));
      safe.historicalComparisons={...buildHistoricalComparisons(Number(row.amount),row.currency,graph),source:'RECONSTRUCTED',asOf:row.createdAt.toISOString()};
    }
    const input = {
      transactionRef: row.transactionRef,
      amount: row.amount.toString(),
      currency: row.currency,
      riskScore: row.riskScore,
      riskLevel: row.riskLevel,
      modelVersion: row.modelVersion,
      provenance: provenance(row.rawPayload),
      evidence: safe as Parameters<
        typeof buildSimpleRiskExplanation
      >[0]["evidence"],
    };

    const common = {
      id: row.id,
      transactionRef: row.transactionRef,
      amount: row.amount.toString(),
      currency: row.currency,
      riskScore: row.riskScore,
      riskLevel: row.riskLevel,
      provenance: provenance(row.rawPayload),
    };

    if (
      actor.role === Role.MERCHANT_OWNER ||
      actor.role === Role.VIEWER
    ) {
      return {
        ...common,
        accessLevel: "RESTRICTED" as const,
        allowedLevels: ["simple"],
        simpleExplanation: buildRestrictedRiskExplanation(
          input,
          actor.role,
        ),
      };
    }

    return {
      ...common,
      accessLevel: "FULL" as const,
      allowedLevels: ["simple", "analyst", "technical"],
      modelVersion: row.modelVersion,
      summary: row.aiExplanation,
      evidence: safe,
      simpleExplanation: buildSimpleRiskExplanation(input),
    };
  }
}
