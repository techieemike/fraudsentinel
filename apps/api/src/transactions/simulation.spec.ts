import { ConfigService } from '@nestjs/config';
import { Role } from '@prisma/client';
import { CORE_PAYMENT_CHANNELS } from './payment-channel';
import { DEFAULT_CHANNEL_MIX } from './simulation-config';
import { generateSynthetic, ScenarioMix } from './simulation-generator';
import { SimulationService } from './simulation.service';
import { PrismaService } from '../prisma/prisma.service';

import { processingActor } from './processing-actor';
describe('Synthetic generator and control security',()=>{
  const mix:ScenarioMix={LOW:85,MEDIUM:10,HIGH:4,CRITICAL:1};
  const run={id:'test-run',sequence:1,createdAt:new Date('2026-11-22T00:00:00Z'),rate:1,scenarioMix:mix};
  it('generates reproducible identities and separates ground truth from model inputs',()=>{const first=generateSynthetic(run,'merchant');expect(first).toEqual(generateSynthetic(run,'merchant'));expect(first.input.synthetic).toBe(true);expect(first.input).not.toHaveProperty('scenario');expect(first.input).not.toHaveProperty('groundTruthFraud');expect(first.input).not.toHaveProperty('riskScore');expect(first.input.eventId).toMatch(/^[a-f0-9-]{36}$/);expect(Number(first.input.amount)).toBeGreaterThan(0);});
  it('assigns generated transactions only authoritative core payment channels',()=>{const channels=Array.from({length:5000},(_,sequence)=>generateSynthetic({...run,sequence},'merchant').input.paymentChannel);expect(new Set(channels)).toEqual(new Set(CORE_PAYMENT_CHANNELS));for(const channel of channels)expect(CORE_PAYMENT_CHANNELS).toContain(channel);});
  it('generates the configured scenario mix without claiming a predicted-risk distribution',()=>{const counts={LOW:0,MEDIUM:0,HIGH:0,CRITICAL:0};let fraud=0;for(let sequence=0;sequence<5000;sequence++){const value=generateSynthetic({...run,sequence},'merchant');counts[value.scenario]++;fraud+=Number(value.groundTruthFraud);}for(const key of Object.keys(mix) as Array<keyof ScenarioMix>)expect(Math.abs(counts[key]/50-mix[key])).toBeLessThan(2);expect(fraud).toBeGreaterThan(0);expect(fraud).toBeLessThan(500);});
  it('samples the configured channel mix and supports a single-channel run',()=>{
    const counts:Record<string,number>={'Mobile Money':0,Card:0,'Bank Transfer':0,USSD:0};
    for(let sequence=0;sequence<5000;sequence++)counts[generateSynthetic({...run,sequence,channelMix:DEFAULT_CHANNEL_MIX},'merchant').input.paymentChannel!]++;
    for(const channel of CORE_PAYMENT_CHANNELS)expect(Math.abs(counts[channel]/50-DEFAULT_CHANNEL_MIX[channel])).toBeLessThan(2);
    const exclusive={'Mobile Money':0,Card:0,'Bank Transfer':0,USSD:100};
    const single=Array.from({length:50},(_,sequence)=>generateSynthetic({...run,sequence,channelMix:exclusive},'merchant').input.paymentChannel);
    expect(new Set(single)).toEqual(new Set(['USSD']));
  });
  it('keeps channel-specific attributes canonical and independent from scenario labels',()=>{
    const generated=generateSynthetic({...run,channelMix:{'Mobile Money':0,Card:100,'Bank Transfer':0,USSD:0}},'merchant');
    expect(generated.input.paymentChannel).toBe('Card');
    expect(generated.input.country).toBe('NG');
    expect(generated.input.deviceId).toContain('-card-device-');
    expect(generated.input.networkId).toContain('-card-network-');
    expect(generated.input).not.toHaveProperty('scenario');
  });
  const db={user:{findFirst:jest.fn()},organization:{findFirst:jest.fn()},merchant:{findFirst:jest.fn()},simulationRun:{findFirst:jest.fn(),create:jest.fn(),updateMany:jest.fn()},auditLog:{create:jest.fn()},$transaction:jest.fn()};
  const admin={id:'admin',orgId:'tenant-a',role:Role.ADMIN};
  const service=(env:Record<string,string>={NODE_ENV:'test',SIMULATOR_ENABLED:'true'})=>new SimulationService(db as unknown as PrismaService,new ConfigService(env));
  beforeEach(()=>{jest.resetAllMocks();db.user.findFirst.mockResolvedValue({id:'admin'});db.organization.findFirst.mockResolvedValue({id:'tenant-a'});db.merchant.findFirst.mockResolvedValue({id:'merchant'});db.simulationRun.create.mockResolvedValue({id:'run'});db.$transaction.mockImplementation(fn=>fn(db));});
  it.each([Role.ANALYST,Role.MERCHANT_OWNER,Role.VIEWER])('denies %s simulator access',async role=>{await expect(service().start({rate:1,scenarioMix:mix},{...admin,role})).rejects.toMatchObject({status:403});expect(db.simulationRun.create).not.toHaveBeenCalled();});
  it('never permits simulation in production, even if enabled',async()=>{await expect(service({NODE_ENV:'production',SIMULATOR_ENABLED:'true'}).start({rate:1,scenarioMix:mix},admin)).rejects.toMatchObject({status:403});});
  it('explains why simulator controls are disabled',async()=>{const disabled=await service({NODE_ENV:'test',SIMULATOR_ENABLED:'false'}).snapshot(admin);expect(disabled.disabledReason).toMatch(/SIMULATOR_ENABLED/);const production=await service({NODE_ENV:'production',SIMULATOR_ENABLED:'true'}).snapshot(admin);expect(production.disabledReason).toMatch(/production/);});
  it('rejects cross-tenant administrator controls',async()=>{await expect(service().start({orgId:'tenant-b',rate:1,scenarioMix:mix},admin)).rejects.toMatchObject({status:403});});
  it('requires a selected organisation for super administrator controls',async()=>{await expect(service().start({rate:1,scenarioMix:mix},{...admin,role:Role.SUPER_ADMIN,orgId:null})).rejects.toMatchObject({status:400});});
  it('persists the channel distribution and records it in the audit metadata',async()=>{
    await service().start({rate:2,scenarioMix:mix,channelMix:{'Mobile Money':100,Card:0,'Bank Transfer':0,USSD:0}},admin);
    expect(db.simulationRun.create).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({rate:2,scenarioMix:mix,channelMix:{'Mobile Money':100,Card:0,'Bank Transfer':0,USSD:0}})}));
    expect(db.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({action:'SIMULATION_STARTED',metadata:expect.objectContaining({channelMix:{'Mobile Money':100,Card:0,'Bank Transfer':0,USSD:0}})})}));
  });
  it('rejects invalid mix and excessive rate',async()=>{await expect(service().start({rate:11,scenarioMix:mix},admin)).rejects.toMatchObject({status:400});await expect(service().start({rate:1,scenarioMix:{...mix,LOW:90}},admin)).rejects.toMatchObject({status:400});});
  it('rejects invalid channel distributions independently of scenario validation',async()=>{
    await expect(service().start({rate:1,scenarioMix:mix,channelMix:{...DEFAULT_CHANNEL_MIX,USSD:9}},admin)).rejects.toMatchObject({status:400});
    await expect(service().start({rate:1,scenarioMix:mix,channelMix:{...DEFAULT_CHANNEL_MIX,'Mobile Money':-1,USSD:56}},admin)).rejects.toMatchObject({status:400});
    await expect(service().start({rate:1,scenarioMix:mix,channelMix:{...DEFAULT_CHANNEL_MIX,'Mobile Money':Number.NaN,USSD:10}},admin)).rejects.toMatchObject({status:400});
    expect(db.simulationRun.create).not.toHaveBeenCalled();
  });
  it('rejects invalid lifecycle transitions',async()=>{db.simulationRun.findFirst.mockResolvedValue({status:'STOPPED'});await expect(service().control('run','resume',admin)).rejects.toMatchObject({status:409});});
  it('validates actual platform initiator identity without forging a tenant administrator',async()=>{const tx={simulationRun:{findFirst:jest.fn().mockResolvedValue({requestedById:'super'})},user:{findFirst:jest.fn().mockResolvedValue({id:'super'})}};await expect(processingActor(tx as any,{orgId:'tenant-a',actorId:null,simulationRunId:'run'},'super')).resolves.toEqual({id:'super'});expect(tx.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({id:'super',OR:[{role:Role.SUPER_ADMIN,orgId:null},{role:Role.ADMIN,orgId:'tenant-a'}]})}));await expect(processingActor(tx as any,{orgId:'tenant-a',actorId:null,simulationRunId:'run'},'forged')).resolves.toBeNull();});
  it('backs off without generating more work when the tenant backlog reaches100',async()=>{
    let owner:string;const local={simulationRun:{findMany:jest.fn().mockResolvedValue([{id:'run',orgId:'tenant-a'}]),updateMany:jest.fn().mockImplementation(({data})=>{owner=data.leaseOwner;return {count:1};}),findFirstOrThrow:jest.fn().mockImplementation(()=>({id:'run',orgId:'tenant-a',status:'RUNNING',leaseOwner:owner})),findFirst:jest.fn().mockResolvedValue({requestedById:'admin'}),update:jest.fn()},user:{findFirst:jest.fn().mockResolvedValue({id:'admin'})},transactionIngestion:{count:jest.fn().mockResolvedValue(100),create:jest.fn()},$queryRawUnsafe:jest.fn(),$transaction:jest.fn()};local.$transaction.mockImplementation(fn=>fn(local));
    const simulator=new SimulationService(local as any,new ConfigService({NODE_ENV:'test',SIMULATOR_ENABLED:'true'}));await simulator.tick();
    expect(local.simulationRun.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({lastError:'BACKPRESSURE'})}));expect(local.transactionIngestion.create).not.toHaveBeenCalled();
  });
  it('reads durable counters, channel counters and separate ground truth in a consistent snapshot',async()=>{
    const local={user:{findFirst:jest.fn().mockResolvedValue({id:'admin'})},organization:{findFirst:jest.fn().mockResolvedValue({id:'tenant-a'})},simulationRun:{findFirst:jest.fn().mockResolvedValue({id:'run',generated:5,status:'RUNNING',scenarioMix:mix,channelMix:DEFAULT_CHANNEL_MIX})},transactionIngestion:{groupBy:jest.fn().mockImplementation(args=>{
      if(args.by[0]==='syntheticScenario')return Promise.resolve([{syntheticScenario:'LOW',syntheticGroundTruthFraud:false,_count:{_all:5}}]);
      if(args.where?.payload?.equals==='Mobile Money')return Promise.resolve([{status:'SCORED',_count:{_all:3}},{status:'ACCEPTED',_count:{_all:2}}]);
      if(args.where?.payload)return Promise.resolve([]);
      return Promise.resolve([{status:'SCORED',_count:{_all:3}},{status:'ACCEPTED',_count:{_all:2}}]);
    }),count:jest.fn().mockImplementation(args=>Promise.resolve(args.where?.payload?args.where.payload.equals==='Mobile Money'?2:0:2))},$transaction:jest.fn()};local.$transaction.mockImplementation(fn=>fn(local));
    const simulator=new SimulationService(local as any,new ConfigService({NODE_ENV:'test',SIMULATOR_ENABLED:'true'}));const result=await simulator.snapshot(admin);
    expect(local.$transaction).toHaveBeenCalledWith(expect.any(Function),{isolationLevel:'RepeatableRead'});expect(local.transactionIngestion.count).toHaveBeenCalledWith({where:{orgId:'tenant-a',simulationRunId:'run',publishedAt:{not:null}}});expect(result).toMatchObject({enabled:true,disabledReason:null});expect(result.run).toMatchObject({generated:5,accepted:5,published:2,scored:3,pending:2,channelMix:DEFAULT_CHANNEL_MIX,scenarios:[{syntheticScenario:'LOW',syntheticGroundTruthFraud:false,_count:{_all:5}}]});expect(result.run!.channels).toEqual([{channel:'Mobile Money',generated:5,accepted:5,published:2,scored:3,pending:2,failed:0},{channel:'Card',generated:0,accepted:0,published:0,scored:0,pending:0,failed:0},{channel:'Bank Transfer',generated:0,accepted:0,published:0,scored:0,pending:0,failed:0},{channel:'USSD',generated:0,accepted:0,published:0,scored:0,pending:0,failed:0}]);
  });
});
