// Opt-in: new synthetic fixtures in an explicitly guarded isolated database only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PrismaClient, Role } from '@prisma/client';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import * as argon2 from 'argon2';
import Redis from 'ioredis';
import { TransactionsModule } from '../src/transactions/transactions.module';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';
import { RecoveryEmailWorker } from '../src/auth/recovery-email.worker';
import { fixtureMfaLogin } from './fixture-mfa';

async function main(){
  assert.equal(process.env.XAI_ISOLATED_TEST,'1');
  const manifest=JSON.parse(readFileSync(process.argv[2],'utf8'));
  assert.match(manifest.database,/^fraudsentinel_stream_test_[a-f0-9]{12}$/);
  const url=new URL(process.env.DATABASE_URL!);
  assert.equal(url.port,'5456');assert.equal(url.pathname,'/fraudsentinel');assert.ok(['localhost','127.0.0.1'].includes(url.hostname));
  url.hostname='127.0.0.1';url.pathname='/'+manifest.database;
  const db=new PrismaClient({datasourceUrl:url.href});let app:any;
  const redis=new Redis(process.env.REDIS_URL!),prefix='xai-test:'+randomUUID()+':';
  const scopedRedis={eval:(script:string,n:number,...args:Array<string|number>)=>redis.eval(script,n,...args.map((value,index)=>index<n?prefix+value:value)),set:(key:string,value:string,...args:Array<string|number>)=>redis.call('SET',prefix+key,value,...args),get:(key:string)=>redis.get(prefix+key),del:(key:string)=>redis.del(prefix+key)};
  try{
    const org=await db.organization.create({data:{name:'XAI synthetic integration',slug:'xai-'+randomUUID()}});
    const foreign=await db.organization.create({data:{name:'XAI isolation fixture',slug:'xai-'+randomUUID()}});
    const merchant=await db.merchant.create({data:{orgId:org.id,name:'XAI fixture merchant',email:randomUUID()+'@example.invalid'}});
    const createdAt=new Date('2026-11-23T10:00:00Z'),timestamp=new Date('2026-11-23T09:00:00Z');
    const account=randomUUID();
    const foreignMerchant=await db.merchant.create({data:{orgId:foreign.id,name:'XAI foreign merchant',email:randomUUID()+'@example.invalid'}});
    await db.transaction.create({data:{orgId:foreign.id,merchantId:foreignMerchant.id,transactionRef:randomUUID(),amount:9999,currency:'NGN',transactionTimestamp:new Date('2026-11-23T08:40:00Z'),createdAt:new Date('2026-11-23T08:41:00Z'),rawPayload:{synthetic:true,accountId:account}}});
    for(const [amount,event,creation,currency,synthetic] of [
      [50,'2026-11-23T08:00:00Z','2026-11-23T08:01:00Z','NGN',true],
      [100,'2026-11-23T08:10:00Z','2026-11-23T08:11:00Z','NGN',true],
      [150,'2026-11-23T08:20:00Z','2026-11-23T08:21:00Z','NGN',true],
      [9999,'2026-11-23T10:00:00Z','2026-11-23T08:21:00Z','NGN',true], // future event
      [9999,'2026-11-23T08:30:00Z','2026-11-23T11:00:00Z','NGN',true], // late arrival
      [9999,'2026-11-23T08:30:00Z','2026-11-23T08:31:00Z','USD',true],
      [9999,'2026-11-23T08:30:00Z','2026-11-23T08:31:00Z','NGN',false],
    ] as const) await db.transaction.create({data:{orgId:org.id,merchantId:merchant.id,transactionRef:randomUUID(),amount,currency,transactionTimestamp:new Date(event),createdAt:new Date(creation),rawPayload:{synthetic,accountId:account}}});
    const scored=await db.transaction.create({data:{orgId:org.id,merchantId:merchant.id,transactionRef:randomUUID(),amount:320,currency:'NGN',riskScore:87.63,riskLevel:'HIGH',modelVersion:'synthetic-test-evidence',transactionTimestamp:timestamp,createdAt,rawPayload:{synthetic:true,accountId:account},features:{ensembleWeights:{lightgbm:.6,xgboost:0,graphsage:.4}}}});
    const before=JSON.stringify(scored);
    const config=new ConfigService({...process.env,NODE_ENV:'test',DATABASE_URL:url.href,KAFKA_WORKER_ENABLED:'false',SIMULATOR_ENABLED:'false',SIMULATOR_WORKER_ENABLED:'false',IN_APP_NOTIFICATIONS_ENABLED:'false',SANDBOX_ALERTS_ENABLED:'false'});
    const module=await Test.createTestingModule({imports:[ConfigModule.forRoot({isGlobal:true,ignoreEnvFile:true}),PrismaModule,TransactionsModule]})
      .overrideProvider(ConfigService).useValue(config).overrideProvider(PrismaService).useValue(db)
      .overrideProvider(RedisService).useValue({getClient:()=>scopedRedis})
      .overrideProvider(RecoveryEmailWorker).useValue({}).compile();
    app=module.createNestApplication({logger:false});app.setGlobalPrefix('api/v1');await app.listen(0,'127.0.0.1');
    const http=request(app.getHttpServer());
    const password=randomUUID(),hashed=await argon2.hash(password);
    for(const role of [Role.ADMIN,Role.ANALYST,Role.VIEWER,Role.MERCHANT_OWNER,Role.SUPER_ADMIN]){
      const user=await db.user.create({data:{name:'XAI synthetic '+role,email:randomUUID()+'@example.invalid',password:hashed,role,orgId:role===Role.SUPER_ADMIN?null:org.id}});
      if(!await db.permission.findFirst({where:{orgId:null,role,action:'transactions.read'}}))await db.permission.create({data:{orgId:null,role,action:'transactions.read'}});
      const login=await fixtureMfaLogin(http,db as any,{email:user.email,password});
      if(role===Role.MERCHANT_OWNER){
        await http.get('/api/v1/transactions/'+scored.id+'/explanation').auth(login.body.accessToken,{type:'bearer'}).expect(404);
        await db.merchantOwnership.create({data:{orgId:org.id,merchantId:merchant.id,userId:user.id}});
      }
      const response=await http.get('/api/v1/transactions/'+scored.id+'/explanation').auth(login.body.accessToken,{type:'bearer'}).expect(200);
      assert.equal(response.body.riskScore,87.63);assert.equal(response.body.riskLevel,'HIGH');
      assert.equal(response.body.evidence.historicalComparisons.source,'RECONSTRUCTED');
      assert.deepEqual(response.body.evidence.historicalComparisons.relations.accountId,{count:3,averageAmount:100,currentToAverageRatio:3.2});
      assert.ok(!JSON.stringify(response.body).includes(account));
    }
    const outsider=await db.user.create({data:{name:'XAI foreign fixture',email:randomUUID()+'@example.invalid',password:hashed,role:Role.ADMIN,orgId:foreign.id}});
    const login=await fixtureMfaLogin(http,db as any,{email:outsider.email,password});
    await http.get('/api/v1/transactions/'+scored.id+'/explanation').auth(login.body.accessToken,{type:'bearer'}).expect(404);
    await http.get('/api/v1/transactions/'+scored.id+'/explanation').expect(401);
    assert.equal(JSON.stringify(await db.transaction.findUniqueOrThrow({where:{id:scored.id}})),before);
    console.log(JSON.stringify({xaiIntegration:'PASS',roles:5,actualMfa:true,futureEventExcluded:true,lateArrivalExcluded:true,currencyAndProvenanceIsolation:true,crossTenantDenied:true,scoreAndStoredRecordUnchanged:true}));
  }finally{await app?.close();await db.$disconnect();await redis.quit();}
}
main().catch(error=>{console.error('XAI isolated integration failed:',error.name,error.code??'',String(error.stack??'').split('\n').filter(line=>/^\s+at /.test(line)&&line.includes('xai-explanations.integration.ts')).join('\n'));process.exitCode=1;});
