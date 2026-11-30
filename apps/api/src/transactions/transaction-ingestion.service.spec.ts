import { PrismaService } from '../prisma/prisma.service';
import { TransactionIngestionService } from './transaction-ingestion.service';
import { canonicalTransaction, transactionPayloadHash } from './transaction-payload';
import { Role } from '@prisma/client';
describe('TransactionIngestionService durable acceptance',()=>{
  const input={eventId:'0c29286a-8747-484c-81eb-adc7771482c3',merchantId:'merchant-a',transactionRef:'payment-one',amount:'100.00',currency:'NGN',timestamp:'2026-11-14T09:00:00Z'};
  const actor={id:'actor-a',orgId:'tenant-a',role:Role.ADMIN};
  const row={id:'ledger',orgId:actor.orgId,actorId:actor.id,eventId:input.eventId,transactionRef:input.transactionRef,payload:canonicalTransaction(input),payloadHash:transactionPayloadHash(input),status:'ACCEPTED',publishedAt:null,publishAttempts:1};
  const db={user:{findFirst:jest.fn()},permission:{findFirst:jest.fn()},merchant:{findFirst:jest.fn()},transaction:{count:jest.fn()},transactionIngestion:{findFirst:jest.fn(),create:jest.fn(),count:jest.fn(),findUniqueOrThrow:jest.fn(),updateMany:jest.fn()},auditLog:{create:jest.fn()},$transaction:jest.fn()};
  const publisher={publish:jest.fn()};const service=new TransactionIngestionService(db as unknown as PrismaService,publisher);
  beforeEach(()=>{jest.resetAllMocks();db.user.findFirst.mockResolvedValue({role:Role.ADMIN});db.permission.findFirst.mockResolvedValue({id:'grant'});db.merchant.findFirst.mockResolvedValue({id:input.merchantId});db.transaction.count.mockResolvedValue(0);db.transactionIngestion.count.mockResolvedValue(0);db.transactionIngestion.create.mockResolvedValue(row);db.transactionIngestion.findUniqueOrThrow.mockResolvedValue(row);db.transactionIngestion.updateMany.mockResolvedValue({count:1});db.$transaction.mockImplementation((fn:(tx:typeof db)=>unknown)=>fn(db));});
  it('durably accepts and audits without blocking the 202 response on Kafka',async()=>{
    await expect(service.ingest(input,actor)).resolves.toEqual({eventId:input.eventId,status:'ACCEPTED'});
    expect(db.transactionIngestion.create).toHaveBeenCalledWith({data:expect.objectContaining({orgId:actor.orgId,actorId:actor.id,payloadHash:transactionPayloadHash(input)})});
    expect(publisher.publish).not.toHaveBeenCalled();
    expect(db.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({action:'TRANSACTION_ACCEPTED'})}));
  });
  it('publishes server-derived tenant context through the leased worker path',async()=>{
    await expect(service.publishPending('ledger')).resolves.toBe(true);
    expect(publisher.publish).toHaveBeenCalledWith({type:'transaction.received',version:1,orgId:actor.orgId,actorId:actor.id,transaction:canonicalTransaction(input)});
    expect(db.transactionIngestion.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({data:expect.objectContaining({publishedAt:expect.any(Date),publishOwner:null})}));
  });
  it('retains accepted work for bounded retry if Kafka is unavailable',async()=>{publisher.publish.mockRejectedValue(new Error('offline'));await expect(service.publishPending('ledger')).resolves.toBe(false);expect(db.transactionIngestion.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({data:expect.objectContaining({errorCode:'PUBLISH_UNAVAILABLE',nextPublishAt:expect.any(Date)})}));});
  it('rejects unavailable or foreign merchants without accepting work',async()=>{db.merchant.findFirst.mockResolvedValue(null);await expect(service.ingest(input,actor)).rejects.toMatchObject({status:404});expect(db.transactionIngestion.create).not.toHaveBeenCalled();expect(publisher.publish).not.toHaveBeenCalled();});
  it('rejects an actor without a tenant before merchant lookup',async()=>{await expect(service.ingest(input,{...actor,orgId:null})).rejects.toMatchObject({status:403});expect(db.merchant.findFirst).not.toHaveBeenCalled();});
  it('denies revoked role or ingestion permission before persistence',async()=>{db.user.findFirst.mockResolvedValue({role:Role.VIEWER});await expect(service.ingest(input,actor)).rejects.toMatchObject({status:403});db.user.findFirst.mockResolvedValue({role:Role.ADMIN});db.permission.findFirst.mockResolvedValue(null);await expect(service.ingest(input,actor)).rejects.toMatchObject({status:403});expect(db.transactionIngestion.create).not.toHaveBeenCalled();});
  it('returns the existing state without duplicating accepted/scored events',async()=>{db.transactionIngestion.findFirst.mockResolvedValue({...row,status:'SCORED',publishedAt:new Date()});await expect(service.ingest(input,actor)).resolves.toMatchObject({status:'SCORED'});expect(db.transactionIngestion.create).not.toHaveBeenCalled();expect(publisher.publish).not.toHaveBeenCalled();});
  it('rejects conflicting duplicate payloads with 409',async()=>{db.transactionIngestion.findFirst.mockResolvedValue(row);await expect(service.ingest({...input,amount:'200.00'},actor)).rejects.toMatchObject({status:409});expect(publisher.publish).not.toHaveBeenCalled();});
  it('normalizes equivalent decimal/time representations for idempotency',()=>{expect(transactionPayloadHash(input)).toBe(transactionPayloadHash({...input,amount:'100.0',timestamp:'2026-11-14T10:00:00+01:00',synthetic:false}));});
  it('rejects unsafe future timestamps',async()=>{await expect(service.ingest({...input,timestamp:new Date(Date.now()+3600000).toISOString()},actor)).rejects.toMatchObject({status:400});});
  it('scopes status lookup to the authenticated tenant',async()=>{db.transactionIngestion.findFirst.mockResolvedValue(null);await expect(service.status(input.eventId,actor)).rejects.toMatchObject({status:404});expect(db.transactionIngestion.findFirst).toHaveBeenCalledWith(expect.objectContaining({where:{orgId:actor.orgId,eventId:input.eventId}}));});
  it('restricts merchant status visibility to owned merchants',async()=>{db.transactionIngestion.findFirst.mockResolvedValue(null);await expect(service.status(input.eventId,{...actor,role:Role.MERCHANT_OWNER})).rejects.toMatchObject({status:404});expect(db.transactionIngestion.findFirst).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({merchant:{ownerships:{some:{orgId:actor.orgId,userId:actor.id}}}})}));});
  it('does not publish a row already leased by another publisher',async()=>{db.transactionIngestion.updateMany.mockResolvedValue({count:0});await expect(service.publishPending('ledger')).resolves.toBe(false);expect(publisher.publish).not.toHaveBeenCalled();});
});
