// Opt-in real Kafka/ML smoke test. Originals are read only; writes target a guarded isolated database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createServer as createTcpServer, connect, Socket } from 'node:net';
import { Prisma, PrismaClient, Role } from '@prisma/client';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import Redis from 'ioredis';
import request from 'supertest';
import * as argon2 from 'argon2';
import { TransactionsModule } from '../src/transactions/transactions.module';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';
import { RecoveryEmailWorker } from '../src/auth/recovery-email.worker';
import { fixtureMfaLogin } from './fixture-mfa';
import { classifyFraudRisk } from '../src/transactions/fraud-risk-classification';
import { TransactionWorker } from '../src/transactions/transaction-worker';
import { Kafka } from 'kafkajs';
import { NotificationsModule } from '../src/notifications/notifications.module';
import { NotificationWorker } from '../src/notifications/notification.worker';
import { EscalationsModule } from '../src/escalations/escalations.module';
import { SimulationService } from '../src/transactions/simulation.service';
import { StreamMetrics } from '../src/transactions/stream-metrics';
import { kafkaSocketFactory } from '../src/transactions/kafka-connection';
async function main() {
  assert.equal(process.env.STREAM_STACK_TEST,'1');
  const manifestPath=process.argv[2]; const manifest=JSON.parse(readFileSync(manifestPath,'utf8'));
  assert.match(manifest.database,/^fraudsentinel_stream_test_[a-f0-9]{12}$/); assert.match(manifest.topic,/^fraudsentinel\.integration\.[a-f0-9]{12}$/);
  const originalUrl=new URL(process.env.DATABASE_URL!); assert.equal(originalUrl.pathname,'/fraudsentinel'); assert.equal(originalUrl.port,'5456'); assert.ok(['localhost','127.0.0.1'].includes(originalUrl.hostname));
  const directBenchmark=process.env.STREAM_DIRECT_BENCHMARK==='1';if(directBenchmark)assert.equal(process.env.STREAM_BOUNDED_BENCHMARK,'1');
  const connectionLimit=directBenchmark?12:6;
  const url=new URL(originalUrl); url.hostname='127.0.0.1';url.pathname='/'+manifest.database; url.searchParams.set('connection_limit',String(connectionLimit));
  let databaseAvailable=true;const sockets=new Set<Socket>();
  const databaseProxy=createTcpServer(client=>{if(!databaseAvailable){client.destroy();return;}client.setNoDelay(true);const upstream=connect(5456,'127.0.0.1');upstream.setNoDelay(true);for(const socket of [client,upstream]){sockets.add(socket);socket.on('close',()=>sockets.delete(socket));}client.on('error',()=>upstream.destroy());upstream.on('error',()=>client.destroy());client.on('close',()=>upstream.destroy());upstream.on('close',()=>client.destroy());client.pipe(upstream).pipe(client);});
  await new Promise<void>(resolve=>databaseProxy.listen(0,'127.0.0.1',resolve));
  const proxiedUrl=new URL(url);proxiedUrl.hostname='127.0.0.1';proxiedUrl.port=String((databaseProxy.address() as {port:number}).port);proxiedUrl.searchParams.set('connect_timeout','2');proxiedUrl.searchParams.set('pool_timeout','10');
  const original=new PrismaClient(), isolated=new PrismaClient({ datasourceUrl:url.href }),applicationDatabase=new PrismaClient({datasourceUrl:directBenchmark?url.href:proxiedUrl.href});
  const liveRedis=new Redis(process.env.REDIS_URL!); const prefix='stream-test:'+randomUUID()+':';
  const redis={eval:(script:string,n:number,...args:Array<string|number>)=>liveRedis.eval(script,n,...args.map((value,index)=>index<n?prefix+value:value)),set:(key:string,value:string,...args:Array<string|number>)=>liveRedis.call('SET',prefix+key,value,...args),get:(key:string)=>liveRedis.get(prefix+key),del:(key:string)=>liveRedis.del(prefix+key)};
  let app: any;
  const kafka=new Kafka({brokers:['127.0.0.1:9092'],clientId:'stream-verification',socketFactory:kafkaSocketFactory});
  const admin=kafka.admin();await admin.connect();
  const deadLetterCount=async()=> (await admin.fetchTopicOffsets(manifest.topic+'.dead-letter')).reduce((total,row)=>total+BigInt(row.high)-BigInt(row.low),0n);
  let scorerAvailable=true;
  const scorer=createServer(async(req,res)=>{
    if(!scorerAvailable){res.writeHead(503);res.end();return;}
    try {const chunks=[];for await(const chunk of req)chunks.push(chunk);const result=await fetch(process.env.STREAM_SCORER_URL??'http://127.0.0.1:8000/score',{method:'POST',headers:{'Content-Type':'application/json'},body:Buffer.concat(chunks).toString()});res.writeHead(result.status,{'Content-Type':'application/json'});res.end(await result.text());}
    catch {res.writeHead(503);res.end();}
  });
  await new Promise<void>(resolve=>scorer.listen(0,'127.0.0.1',resolve));
  const scorerPort=(scorer.address() as {port:number}).port;
  try {
    const tenant=await original.organization.findUniqueOrThrow({where:{slug:'ttt'}}); assert.ok(tenant.isActive);
    const existingMerchant=await original.merchant.findFirstOrThrow({where:{orgId:tenant.id,isActive:true}});
    const other=await original.organization.findFirstOrThrow({where:{id:{not:tenant.id},isActive:true}});
    for(const org of [tenant,other]) await isolated.organization.upsert({where:{id:org.id},update:{},create:{id:org.id,name:org.name,slug:org.slug,isActive:true}});
    const merchant=await isolated.merchant.create({data:{orgId:tenant.id,name:existingMerchant.name+' isolated run',email:randomUUID()+'@example.invalid'}});
    const foreign=await isolated.merchant.create({data:{orgId:other.id,name:'Foreign synthetic fixture',email:randomUUID()+'@example.invalid'}});
    for(const [role,actions] of [[Role.ADMIN,['transactions.ingest','transactions.read','dashboard.read','escalations.read','escalations.resolve']],[Role.ANALYST,['transactions.read','dashboard.read','escalations.manage','escalations.read']],[Role.SUPER_ADMIN,['dashboard.read']],[Role.MERCHANT_OWNER,['dashboard.read','transactions.read']],[Role.VIEWER,['dashboard.read','transactions.read']]] as const)for(const action of actions) if(!await isolated.permission.findFirst({where:{orgId:null,role,action}})) await isolated.permission.create({data:{role,orgId:null,action}});
    const password=randomUUID(); const actor=await isolated.user.create({data:{orgId:tenant.id,role:Role.ADMIN,name:'Isolated TTT stream fixture',email:randomUUID()+'@example.invalid',password:await argon2.hash(password)}});
    const config=new ConfigService({...process.env,NODE_ENV:'test',DATABASE_URL:url.href,KAFKA_BROKERS:'127.0.0.1:9092',KAFKA_TRANSACTION_TOPIC:manifest.topic,KAFKA_GROUP_ID:manifest.groupId,KAFKA_DEAD_LETTER_TOPIC:manifest.topic+'.dead-letter',KAFKA_WORKER_ENABLED:'true',SIMULATOR_ENABLED:'true',SIMULATOR_WORKER_ENABLED:'false',IN_APP_NOTIFICATIONS_ENABLED:'false',SANDBOX_ALERTS_ENABLED:'false',FRAUD_SCORER_URL:`http://127.0.0.1:${scorerPort}/score`});
    const module=await Test.createTestingModule({imports:[ConfigModule.forRoot({isGlobal:true,ignoreEnvFile:true}),PrismaModule,TransactionsModule,NotificationsModule,EscalationsModule]})
      .overrideProvider(ConfigService).useValue(config).overrideProvider(PrismaService).useValue(applicationDatabase).overrideProvider(RedisService).useValue({getClient:()=>redis}).overrideProvider(RecoveryEmailWorker).useValue({}).compile();
    app=module.createNestApplication({logger:false}); app.setGlobalPrefix('api/v1'); app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true})); await app.listen(0,'127.0.0.1');
    const http=request(app.getHttpServer()); const login=await fixtureMfaLogin(http,isolated as any,{email:actor.email,password}); const token=login.body.accessToken;
    const run=randomUUID(), timestamp=Date.now();
    const base={eventId:randomUUID(),transactionRef:'stream-'+run+'-first',merchantId:merchant.id,amount:'230.00',currency:'NGN',timestamp:new Date(timestamp-1000).toISOString(),synthetic:true,accountId:run,deviceId:run,networkId:run};
    await http.post('/api/v1/transactions').auth(token,{type:'bearer'}).send({...base,merchantId:foreign.id}).expect(404);
    const evidence=[];
    for(const input of [base,{...base,eventId:randomUUID(),transactionRef:'stream-'+run+'-second',amount:'1500.00',timestamp:new Date(timestamp).toISOString()}]) {
      const started=performance.now(); const accepted=await http.post('/api/v1/transactions').auth(token,{type:'bearer'}).send(input).expect(202); assert.equal(accepted.body.status,'ACCEPTED');
      let row:any;
      for(let attempt=0;attempt<100;attempt++) {row=await isolated.transaction.findFirst({where:{orgId:tenant.id,transactionRef:input.transactionRef},include:{escalations:true}});if(row)break;await new Promise(resolve=>setTimeout(resolve,200));}
      assert.ok(row,'Kafka worker must persist scored transaction');assert.equal(row.rawPayload.synthetic,true);assert.ok(Number.isFinite(row.riskScore));assert.ok(row.modelVersion);assert.ok(row.aiExplanation);assert.equal(row.riskLevel,classifyFraudRisk(row.riskScore));
      assert.equal(row.reviewStatus,row.riskLevel==='LOW'?'CLOSED':'OPEN'); assert.equal(row.escalations.length,0);
      assert.equal(await isolated.auditLog.count({where:{entityId:row.id,action:'TRANSACTION_SCORED'}}),1);
      if(process.env.STREAM_SCORER_URL){assert.equal(row.modelVersion,'synthetic-trees-graphsage-v3.1');assert.equal(row.features.explanationEvidence.status,'AVAILABLE');assert.equal(Object.keys(row.features.modelProbabilities).length,3);assert.ok(row.features.ensembleWeights);}
      evidence.push({transactionRef:row.transactionRef,tenantSlug:'ttt',score:row.riskScore,riskLevel:row.riskLevel,modelVersion:row.modelVersion,graphProbability:row.features.graphProbability,modelProbabilities:row.features.modelProbabilities,ensembleWeights:row.features.ensembleWeights,elapsedMs:performance.now()-started});
    }
    assert.equal(evidence[0].graphProbability,null);assert.equal(typeof evidence[1].graphProbability,'number');
    await http.post('/api/v1/transactions').auth(token,{type:'bearer'}).send(base).expect(202);assert.equal(await isolated.transaction.count({where:{orgId:tenant.id,transactionRef:base.transactionRef}}),1);
    await http.post('/api/v1/transactions').auth(token,{type:'bearer'}).send({...base,amount:'231.00'}).expect(409);
    const waitStatus=async(eventId:string,status:string)=>{for(let i=0;i<150;i++){const response=await http.get('/api/v1/transactions/processing/'+eventId).auth(token,{type:'bearer'}).expect(200);if(response.body.status===status)return response.body;await new Promise(resolve=>setTimeout(resolve,200));}assert.fail('Processing status did not reach '+status);};
    await waitStatus(base.eventId,'SCORED');
    scorerAvailable=false;
    const dlqBefore=await deadLetterCount();
    const failed={...base,eventId:randomUUID(),transactionRef:'stream-'+run+'-failure'};
    await http.post('/api/v1/transactions').auth(token,{type:'bearer'}).send(failed).expect(202);
    const failure=await waitStatus(failed.eventId,'FAILED');assert.equal(failure.errorCode,'SCORING_FAILED');assert.equal(failure.attempts,3);
    for(let i=0;i<50 && await deadLetterCount()<=dlqBefore;i++)await new Promise(resolve=>setTimeout(resolve,100));
    assert.ok(await deadLetterCount()>dlqBefore,'Exhausted event must reach Kafka dead-letter topic');
    assert.equal(await isolated.transaction.count({where:{orgId:tenant.id,transactionRef:failed.transactionRef}}),0);
    scorerAvailable=true;
    await http.post('/api/v1/transactions/processing/'+failed.eventId+'/retry').auth(token,{type:'bearer'}).expect(202);
    await waitStatus(failed.eventId,'SCORED');
    await http.post('/api/v1/transactions/processing/'+failed.eventId+'/retry').auth(token,{type:'bearer'}).expect(409);
    const worker=app.get(TransactionWorker);await worker.onModuleDestroy();
    const queued={...base,eventId:randomUUID(),transactionRef:'stream-'+run+'-restart'};
    await http.post('/api/v1/transactions').auth(token,{type:'bearer'}).send(queued).expect(202);
    const queuedStatus=await http.get('/api/v1/transactions/processing/'+queued.eventId).auth(token,{type:'bearer'}).expect(200);assert.equal(queuedStatus.body.status,'ACCEPTED');
    await worker.onModuleInit();await waitStatus(queued.eventId,'SCORED');
    assert.equal(await isolated.transaction.count({where:{orgId:tenant.id,transactionRef:queued.transactionRef}}),1);
    const concurrent={...base,eventId:randomUUID(),transactionRef:'stream-'+run+'-concurrent'};
    await Promise.all([1,2].map(()=>http.post('/api/v1/transactions').auth(token,{type:'bearer'}).send(concurrent).expect(202)));
    await waitStatus(concurrent.eventId,'SCORED');
    assert.equal(await isolated.transactionIngestion.count({where:{orgId:tenant.id,eventId:concurrent.eventId}}),1);
    assert.equal(await isolated.transaction.count({where:{orgId:tenant.id,transactionRef:concurrent.transactionRef}}),1);
    // Real broker replay, including waiting for committed offsets, not a sleep
    // after an API request that simply avoids publishing duplicate work.
    const replay=kafka.producer();await replay.connect();
    try{await replay.send({topic:manifest.topic,messages:[1,2].map(()=>({key:run,value:JSON.stringify({type:'transaction.received',version:1,orgId:tenant.id,actorId:actor.id,transaction:base})}))});}finally{await replay.disconnect();}
    const ends=await admin.fetchTopicOffsets(manifest.topic);let committed=false;
    for(let i=0;i<100;i++){const offsets=(await admin.fetchOffsets({groupId:manifest.groupId,topics:[manifest.topic]}))[0].partitions;committed=ends.every(end=>{const value=BigInt(offsets.find(row=>row.partition===end.partition)?.offset??'-1');return (value>BigInt(end.low)?value:BigInt(end.low))>=BigInt(end.high);});if(committed)break;await new Promise(resolve=>setTimeout(resolve,100));}assert.ok(committed,'Replay must actually be consumed and committed');
    assert.equal(await isolated.transaction.count({where:{orgId:tenant.id,transactionRef:base.transactionRef}}),1);assert.equal(await isolated.auditLog.count({where:{entityId:(await isolated.transaction.findFirstOrThrow({where:{orgId:tenant.id,transactionRef:base.transactionRef}})).id,action:'TRANSACTION_SCORED'}}),1);
    if(!directBenchmark){
    await worker.onModuleDestroy();
    const databaseFault={...base,eventId:randomUUID(),transactionRef:'database-recovery-'+run};
    await http.post('/api/v1/transactions').auth(token,{type:'bearer'}).send(databaseFault).expect(202);
    const errorCount=app.get(StreamMetrics).snapshot().errors;
    databaseAvailable=false;for(const socket of sockets)socket.destroy();
    await worker.onModuleInit();await new Promise(resolve=>setTimeout(resolve,6000));
    assert.ok(app.get(StreamMetrics).snapshot().errors>errorCount,'Actual database transport failure must be observed');
    assert.equal(await isolated.transaction.count({where:{orgId:tenant.id,transactionRef:databaseFault.transactionRef}}),0);
    databaseAvailable=true;await waitStatus(databaseFault.eventId,'SCORED');
    writeFileSync(manifestPath+'.recovery.json',JSON.stringify({status:'PASS',actualKafkaReplayCommitted:true,oneTransactionAndScoreAudit:true,isolatedDatabaseTransportFailureObserved:true,automaticRecoveryWithoutDLQ:true},null,2));
    }
    if(process.env.STREAM_SCORER_URL){
      const analystPassword=randomUUID(),foreignPassword=randomUUID();
      const analyst=await isolated.user.create({data:{orgId:tenant.id,role:Role.ANALYST,name:'Synthetic analyst',email:randomUUID()+'@example.invalid',password:await argon2.hash(analystPassword)}});
      const foreignAdmin=await isolated.user.create({data:{orgId:other.id,role:Role.ADMIN,name:'Other tenant fixture',email:randomUUID()+'@example.invalid',password:await argon2.hash(foreignPassword)}});
      const analystToken=(await fixtureMfaLogin(http,isolated as any,{email:analyst.email,password:analystPassword})).body.accessToken;
      const foreignToken=(await fixtureMfaLogin(http,isolated as any,{email:foreignAdmin.email,password:foreignPassword})).body.accessToken;
      await http.get('/api/v1/transactions/processing/'+base.eventId).auth(foreignToken,{type:'bearer'}).expect(404);
      const start=new Date();start.setUTCHours(1,0,0,0);let critical:any;
      for(let i=0;i<3;i++){
        const input={...base,amount:'5000.00',eventId:randomUUID(),transactionRef:'critical-'+run+'-'+i,timestamp:new Date(start.getTime()+i*1000).toISOString()};
        await http.post('/api/v1/transactions').auth(token,{type:'bearer'}).send(input).expect(202);await waitStatus(input.eventId,'SCORED');
        const row=await isolated.transaction.findFirstOrThrow({where:{orgId:tenant.id,transactionRef:input.transactionRef}});if(row.riskLevel==='CRITICAL'){critical=row;break;}
      }
      assert.ok(critical,'Actual model must classify the observed synthetic ring as CRITICAL');
      const notifications=app.get(NotificationWorker);for(let i=0;i<200&&await notifications.deliverNext();i++){}
      const prediction=await isolated.inAppNotification.findFirstOrThrow({where:{orgId:tenant.id,recipientId:actor.id,transactionId:critical.id,type:'CRITICAL_PREDICTION'}});assert.equal(prediction.priority,'URGENT');
      const created=await http.post('/api/v1/escalations').auth(analystToken,{type:'bearer'}).send({transactionId:critical.id,reason:'Investigated actual supported graph evidence'}).expect(201);
      await http.patch('/api/v1/escalations/'+created.body.id+'/decision').auth(analystToken,{type:'bearer'}).send({decision:'APPROVED',resolution:'Not authorised for analyst'}).expect(403);
      await http.patch('/api/v1/escalations/'+created.body.id+'/decision').auth(foreignToken,{type:'bearer'}).send({decision:'APPROVED',resolution:'Foreign administrator denied'}).expect(404);
      await http.patch('/api/v1/escalations/'+created.body.id+'/decision').auth(token,{type:'bearer'}).send({decision:'APPROVED',resolution:'Reviewed model evidence and investigation'}).expect(200);
      for(let i=0;i<200&&await notifications.deliverNext();i++){}
      assert.equal(await isolated.inAppNotification.count({where:{orgId:tenant.id,recipientId:actor.id,transactionId:critical.id}}),2);
      const decision=await isolated.inAppNotification.findFirstOrThrow({where:{orgId:tenant.id,recipientId:analyst.id,escalationId:created.body.id,type:'ESCALATION_DECIDED'}});assert.equal(decision.priority,'NORMAL');
      const closed=await isolated.transaction.findUniqueOrThrow({where:{id:critical.id}});assert.equal(closed.reviewStatus,'CLOSED');assert.equal(closed.decision,'REVIEW');
      await http.patch('/api/v1/notifications/'+prediction.id+'/read').auth(foreignToken,{type:'bearer'}).expect(404);
      await http.patch('/api/v1/notifications/'+prediction.id+'/read').auth(analystToken,{type:'bearer'}).expect(404);
      await http.patch('/api/v1/notifications/'+prediction.id+'/read').auth(token,{type:'bearer'}).expect(200);
      assert.ok((await isolated.inAppNotification.findUniqueOrThrow({where:{id:prediction.id}})).readAt);
      const outbox=await isolated.alertOutbox.findFirstOrThrow({where:{aggregateId:critical.id,eventType:'fraud.in-app.v1'}});await isolated.alertOutbox.update({where:{id:outbox.id},data:{status:'PENDING'}});await notifications.deliverNext();
      assert.equal(await isolated.inAppNotification.count({where:{orgId:tenant.id,recipientId:actor.id,transactionId:critical.id}}),2);
      writeFileSync(manifestPath+'.phase4.json',JSON.stringify({status:'PASS',actualCriticalScore:critical.riskScore,criticalPredictionAndEscalationSeparate:true,decisionNotPaymentDecision:true,recipientAndTenantIsolation:true,readAcknowledgementPersisted:true,replayDeduplicated:true},null,2));
      const mix={LOW:85,MEDIUM:10,HIGH:4,CRITICAL:1};
      await http.post('/api/v1/simulations').auth(analystToken,{type:'bearer'}).send({rate:1,scenarioMix:mix}).expect(403);
      await http.post('/api/v1/simulations').auth(token,{type:'bearer'}).send({orgId:other.id,rate:1,scenarioMix:mix}).expect(403);
      const simulation=await http.post('/api/v1/simulations').auth(token,{type:'bearer'}).send({rate:1,scenarioMix:mix}).expect(201);
      await http.post('/api/v1/simulations').auth(token,{type:'bearer'}).send({rate:1,scenarioMix:mix}).expect(409);
      const simulator=app.get(SimulationService);await simulator.tick();
      const generated=await isolated.transactionIngestion.findFirstOrThrow({where:{simulationRunId:simulation.body.id}});const generatedPayload=generated.payload as Prisma.JsonObject;assert.equal(generated.actorId,null);assert.equal(generatedPayload.synthetic,true);assert.equal(generatedPayload.syntheticGroundTruthFraud,undefined);assert.ok(generated.syntheticScenario);
      await waitStatus(generated.eventId,'SCORED');
      await http.post('/api/v1/simulations/'+simulation.body.id+'/pause').auth(token,{type:'bearer'}).expect(201);await simulator.tick();
      assert.equal(await isolated.transactionIngestion.count({where:{simulationRunId:simulation.body.id}}),1);
      await http.post('/api/v1/simulations/'+simulation.body.id+'/resume').auth(token,{type:'bearer'}).expect(201);
      const restarted=new SimulationService(isolated as any,config);await restarted.tick();
      assert.equal(await isolated.transactionIngestion.count({where:{simulationRunId:simulation.body.id}}),2);
      await http.post('/api/v1/simulations/'+simulation.body.id+'/stop').auth(token,{type:'bearer'}).expect(201);
      await http.post('/api/v1/simulations/'+simulation.body.id+'/resume').auth(token,{type:'bearer'}).expect(409);
      const superPassword=randomUUID(),superUser=await isolated.user.create({data:{role:Role.SUPER_ADMIN,orgId:null,name:'Synthetic platform fixture',email:randomUUID()+'@example.invalid',password:await argon2.hash(superPassword)}});
      const superToken=(await fixtureMfaLogin(http,isolated as any,{email:superUser.email,password:superPassword})).body.accessToken;
      await http.post('/api/v1/simulations').auth(superToken,{type:'bearer'}).send({rate:1,scenarioMix:mix}).expect(400);
      const platformRun=await http.post('/api/v1/simulations').auth(superToken,{type:'bearer'}).send({orgId:tenant.id,rate:1,scenarioMix:mix}).expect(201);await restarted.tick();
      const platformGenerated=await isolated.transactionIngestion.findFirstOrThrow({where:{simulationRunId:platformRun.body.id}});await waitStatus(platformGenerated.eventId,'SCORED');assert.equal(platformGenerated.actorId,null);
      assert.equal((await isolated.simulationRun.findUniqueOrThrow({where:{id:platformRun.body.id}})).requestedById,superUser.id);
      await http.post('/api/v1/simulations/'+platformRun.body.id+'/stop?orgId='+tenant.id).auth(superToken,{type:'bearer'}).expect(201);
      writeFileSync(manifestPath+'.phase5.json',JSON.stringify({status:'PASS',lifecycle:true,restartedServiceContinuedCursor:true,scenarioSeparate:true,adminTenantIsolation:true,selectedTenantSuperInitiatorPreserved:true},null,2));
      const live=await http.get('/api/v1/transactions/live?provenance=SYNTHETIC').auth(token,{type:'bearer'}).expect(200);assert.ok(live.body.data.length);assert.ok(live.body.data.every((row:any)=>row.orgId===tenant.id&&row.provenance==='SYNTHETIC'&&row.rawPayload===undefined));
      await http.get('/api/v1/transactions/live?orgId='+other.id).auth(token,{type:'bearer'}).expect(403);
      await http.get('/api/v1/transactions/live?orgId='+tenant.id).auth(superToken,{type:'bearer'}).expect(200);
      // V2 governance: SUPER_ADMIN receives aggregates only, never tenant case XAI.
      await http.get('/api/v1/transactions/'+critical.id+'/explanation').auth(superToken,{type:'bearer'}).expect(403);
      await http.get('/api/v1/transactions/'+critical.id+'/explanation').auth(token,{type:'bearer'}).expect(200);
      await http.get('/api/v1/transactions/'+critical.id+'/explanation').auth(analystToken,{type:'bearer'}).expect(200);
      await http.get('/api/v1/transactions/'+critical.id+'/explanation').auth(foreignToken,{type:'bearer'}).expect(404);
      for(const role of [Role.VIEWER,Role.MERCHANT_OWNER]){
        const password=randomUUID(),user=await isolated.user.create({data:{orgId:tenant.id,role,name:'Synthetic scoped reader',email:randomUUID()+'@example.invalid',password:await argon2.hash(password)}});
        const reader=(await fixtureMfaLogin(http,isolated as any,{email:user.email,password})).body.accessToken;
        if(role===Role.MERCHANT_OWNER){await http.get('/api/v1/transactions/'+critical.id+'/explanation').auth(reader,{type:'bearer'}).expect(404);await isolated.merchantOwnership.create({data:{orgId:tenant.id,userId:user.id,merchantId:merchant.id}});}
        const explanation=await http.get('/api/v1/transactions/'+critical.id+'/explanation').auth(reader,{type:'bearer'}).expect(200);assert.equal(explanation.body.accessLevel,'RESTRICTED');assert.deepEqual(explanation.body.allowedLevels,['simple']);assert.equal(explanation.body.rawPayload,undefined);assert.equal(explanation.body.evidence,undefined);
        await http.get('/api/v1/transactions/live').auth(reader,{type:'bearer'}).expect(403);
        await http.post('/api/v1/simulations').auth(reader,{type:'bearer'}).send({rate:1,scenarioMix:mix}).expect(403);
      }
      writeFileSync(manifestPath+'.phase6.json',JSON.stringify({status:'PASS',tenantScopedMeasuredMetrics:true,allFiveRoleExplanationAccess:true,merchantOwnershipEnforced:true,lowerRoleControlsDenied:true,noRawPayloadExposure:true},null,2));
      if(process.env.STREAM_BOUNDED_BENCHMARK==='1'){
        const benchmark=await http.post('/api/v1/simulations').auth(token,{type:'bearer'}).send({rate:10,scenarioMix:mix}).expect(201);
        const generator=new SimulationService(applicationDatabase as any,new ConfigService({NODE_ENV:'test',SIMULATOR_ENABLED:'true',SIMULATOR_WORKER_ENABLED:'true'}));
        generator.onModuleInit();
        const started=performance.now();let accepted=0;
        try{
          while(accepted<30&&performance.now()-started<15000){accepted=await isolated.transactionIngestion.count({where:{simulationRunId:benchmark.body.id}});await new Promise(resolve=>setTimeout(resolve,20));}
        }finally{await generator.onModuleDestroy();await http.post('/api/v1/simulations/'+benchmark.body.id+'/stop').auth(token,{type:'bearer'}).expect(201);}
        accepted=await isolated.transactionIngestion.count({where:{simulationRunId:benchmark.body.id}});
        const acceptanceMs=performance.now()-started;assert.ok(accepted>=30&&accepted<=31,'Bounded background run must produce30–31 events');
        for(let i=0;i<150;i++){if(await isolated.transactionIngestion.count({where:{simulationRunId:benchmark.body.id,status:{in:['SCORED','FAILED']}}})===accepted)break;await new Promise(resolve=>setTimeout(resolve,200));}
        const rows=await isolated.transactionIngestion.findMany({where:{simulationRunId:benchmark.body.id},orderBy:{createdAt:'asc'}});
        assert.ok(rows.every(row=>row.status==='SCORED'&&row.publishedAt&&Number.isFinite(row.processingMs)&&Number.isFinite(row.inferenceMs)));
        const intervalMs=rows.at(-1)!.createdAt.getTime()-rows[0].createdAt.getTime();
        const scoringMs=rows.reduce((latest,row)=>Math.max(latest,row.scoredAt!.getTime()),0)-rows[0].createdAt.getTime();
        const timings=rows.map(row=>row.processingMs!).sort((a,b)=>a-b);
        const observedTps=(rows.length-1)/(intervalMs/1000);
        const report={status:'FUNCTIONAL_PASS',scope:'isolated synthetic30–31-transaction short observation; not sustained or production throughput',databaseTransport:directBenchmark?'direct PostgreSQL':'loopback failure-injection proxy',databaseConnectionLimit:connectionLimit,scheduler:'actual background SimulationService',targetTps:10,targetMetInShortObservation:observedTps>=10,sustainedTargetValidated:false,accepted,scored:rows.length,failed:0,acceptanceMs,acceptanceIntervalTps:observedTps,completedOverObservedSeconds:rows.length/(scoringMs/1000),scoringDrainMs:performance.now()-started-acceptanceMs,processingP50Ms:timings[Math.ceil(rows.length*.5)-1],processingP95Ms:timings[Math.ceil(rows.length*.95)-1],meanInferenceHttpMs:rows.reduce((n,row)=>n+row.inferenceMs!,0)/rows.length};
        writeFileSync(manifestPath+'.benchmark.json',JSON.stringify(report,null,2));console.log(JSON.stringify({boundedBenchmark:report}));
      }
    }
    writeFileSync(manifestPath+'.phase2.json',JSON.stringify({status:'PASS',synthetic:true,conflictingDuplicate409:true,concurrentAcceptanceRows:1,scorerFailureAttempts:failure.attempts,deadLetterVerified:true,failedRetryRecovered:true,consumerRestartRecovered:true},null,2));
    writeFileSync(manifestPath+'.phase1.json',JSON.stringify({status:'PASS',synthetic:true,isolatedDatabase:manifest.database,evidence},null,2));
    if(process.env.STREAM_SCORER_URL)writeFileSync(manifestPath+'.phase3.json',JSON.stringify({status:'PASS',synthetic:true,isolatedDatabase:manifest.database,evidence},null,2));
    console.log(JSON.stringify({phase1:'PASS',isolatedDatabase:manifest.database,realScoredTransactions:evidence,crossTenantDenied:true,duplicateRows:1}));
  } finally {databaseAvailable=true;await app?.close();await admin.disconnect();await new Promise<void>(resolve=>scorer.close(()=>resolve()));await applicationDatabase.$disconnect();for(const socket of sockets)socket.destroy();await new Promise<void>(resolve=>databaseProxy.close(()=>resolve()));await isolated.$disconnect();await original.$disconnect();let cursor='0';do{const [next,keys]=await liveRedis.scan(cursor,'MATCH',prefix+'*','COUNT',1000);cursor=next;if(keys.length)await liveRedis.del(...keys);}while(cursor!=='0');await liveRedis.quit();}
}
main().catch(error=>{console.error('Streaming smoke failed:',error.name,error instanceof assert.AssertionError?error.message:'Sensitive details suppressed.',String(error.stack??'').split('\n').filter(line=>line.includes('transaction-streaming.integration.ts')).join('\n'));process.exitCode=1;});
