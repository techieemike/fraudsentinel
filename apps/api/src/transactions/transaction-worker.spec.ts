import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionWorker } from './transaction-worker';
import { RiskThresholdsService } from './risk-thresholds.service';
import { StreamMetrics } from './stream-metrics';
import { transactionPayloadHash } from './transaction-payload';

describe('TransactionWorker', () => {
  const event = JSON.stringify({
    type: 'transaction.received', version: 1, orgId: 'tenant-a', actorId: 'actor-a',
    transaction: {
      eventId: '0c29286a-8747-484c-81eb-adc7771482c3', merchantId: 'merchant-a',
      transactionRef: 'demo-one', amount: '230.00', currency: 'NGN',
      timestamp: '2026-11-14T02:30:00Z', synthetic: true,
    },
  });
  const tx = {
    $queryRawUnsafe: jest.fn(),
    permission: { findFirst: jest.fn() },
    transactionIngestion: { findFirst: jest.fn(), findUniqueOrThrow: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
    merchant: { findFirst: jest.fn() },
    user: { findFirst: jest.fn() },
    transaction: {
      findFirst: jest.fn(), findMany: jest.fn(), createMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    escalation: { create: jest.fn() },
    alertOutbox: { create: jest.fn() },
    auditLog: { create: jest.fn() },
  };
  const prisma = { ...tx, $transaction: jest.fn() };
  const thresholds = { get: jest.fn() };
  const rules = { evaluateForTransaction: jest.fn() };
  const worker = new TransactionWorker(
    new ConfigService({ FRAUD_SCORER_URL: 'http://127.0.0.1:8000/score' }),
    prisma as unknown as PrismaService,
    thresholds as unknown as RiskThresholdsService,
    rules as never,
    new StreamMetrics(),
  );
  const fetchMock = jest.spyOn(globalThis, 'fetch');

  beforeEach(() => {
    jest.resetAllMocks();
    const accepted = { id: 'ledger', actorId: 'actor-a', status: 'PROCESSING', payloadHash: transactionPayloadHash(JSON.parse(event).transaction) };
    tx.transactionIngestion.findFirst.mockResolvedValue(accepted);
    tx.transactionIngestion.findUniqueOrThrow.mockResolvedValue(accepted);
    tx.transactionIngestion.updateMany.mockResolvedValue({ count: 1 });
    tx.permission.findFirst.mockResolvedValue({ id: 'grant' });
    thresholds.get.mockResolvedValue({ medium: 40, high: 70, critical: 90 });
    rules.evaluateForTransaction.mockResolvedValue({ action: null, ruleIds: [], reason: null });
    tx.merchant.findFirst.mockResolvedValue({ id: 'merchant-a' });
    tx.user.findFirst.mockResolvedValue({ id: 'actor-a' });
    tx.transaction.findMany.mockResolvedValue([{ amount: 50 }]);
    tx.transaction.createMany.mockResolvedValue({ count: 1 });
    tx.transaction.findUniqueOrThrow.mockResolvedValue({ id: 'payment-a' });
    tx.escalation.create.mockResolvedValue({ id: 'case-a' });
    prisma.$transaction.mockImplementation((callback: (client: typeof tx) => unknown) => callback(tx));
  });

  afterAll(() => fetchMock.mockRestore());
  it('refuses unauthenticated production scoring before connecting to Kafka',async()=>{
    const production=new TransactionWorker(new ConfigService({NODE_ENV:'production',KAFKA_WORKER_ENABLED:'true',KAFKA_BROKERS:'localhost:9092',FRAUD_SCORER_URL:'http://ml:8001/score'}),prisma as unknown as PrismaService,thresholds as unknown as RiskThresholdsService,rules as never,new StreamMetrics());
    await expect(production.onModuleInit()).rejects.toThrow('service authentication key');
  });

  it.each([
    [39.99, 'LOW', 'ALLOW', 'CLOSED'],
    [40, 'MEDIUM', 'REVIEW', 'OPEN'],
    [70, 'HIGH', 'REVIEW', 'OPEN'],
    [89.99, 'HIGH', 'REVIEW', 'OPEN'],
    [90, 'CRITICAL', 'REVIEW', 'OPEN'],
    [100, 'CRITICAL', 'REVIEW', 'OPEN'],
  ])('routes score %s to %s and records the model outputs', async (score, riskLevel, decision, reviewStatus) => {
    fetchMock.mockResolvedValue(Response.json({
      score, version: 'synthetic-hybrid-v1', explanation: 'Observed related activity',
      tabularProbability: 0.3, graphProbability: score / 100,
    }));
    await worker.process(event);
    expect(tx.transaction.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { AND: [
        {
          orgId: 'tenant-a', currency: 'NGN',
          transactionTimestamp: { lt: new Date('2026-11-14T02:30:00Z') },
          rawPayload: { path: ['synthetic'], equals: true },
        },
        { merchantId: 'merchant-a' },
      ] },
    }));
    const [, request] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(request?.body))).toEqual({
      orgId: 'tenant-a', merchantId: 'merchant-a', transactionRef: 'demo-one',
      amount: '230.00', currency: 'NGN', timestamp: '2026-11-14T02:30:00Z', graph: { merchant: ['50'] },
    });
    expect(tx.transaction.createMany).toHaveBeenCalledWith({
      skipDuplicates: true,
      data: [expect.objectContaining({
        riskLevel, decision, reviewStatus, rawPayload: { synthetic: true },
        features: expect.objectContaining({ tabularProbability: 0.3, graphProbability: score / 100, graphNeighbors: { merchant: 1 }, historicalComparisons: expect.objectContaining({ currency: 'NGN', currentAmount: 230, historyLimitPerRelation: 5, relations: { merchant: { count: 1, averageAmount: 50, currentToAverageRatio: 4.6 } } }) }),
      })],
    });
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);

    expect(tx.escalation.create).not.toHaveBeenCalled();
    expect(tx.alertOutbox.create).toHaveBeenCalledTimes(['HIGH','CRITICAL'].includes(riskLevel)?2:0);
    if(['HIGH','CRITICAL'].includes(riskLevel))expect(tx.alertOutbox.create).toHaveBeenCalledWith({data:expect.objectContaining({eventType:'fraud.in-app.v1',payload:expect.objectContaining({type:riskLevel==='CRITICAL'?'CRITICAL_PREDICTION':'HIGH_PREDICTION'})})});
  });

  it.each(['NG', 'GB', undefined])(
    'preserves supplied country %p and canonical payment channel',
    async (country) => {
      const original = JSON.parse(event);

      const transaction = {
        ...original.transaction,
        paymentChannel: 'USSD',
        ...(country !== undefined ? { country } : {}),
      };

      const accepted = {
        id: 'ledger',
        actorId: 'actor-a',
        status: 'PROCESSING',
        payloadHash: transactionPayloadHash(transaction),
      };

      tx.transactionIngestion.findFirst.mockResolvedValue(accepted);
      tx.transactionIngestion.findUniqueOrThrow.mockResolvedValue(accepted);

      fetchMock.mockResolvedValue(Response.json({
        score: 20,
        version: 'test',
        explanation: 'Observed amount',
        tabularProbability: 0.2,
        graphProbability: null,
      }));

      await worker.process(JSON.stringify({
        ...original,
        transaction,
      }));

      expect(rules.evaluateForTransaction).toHaveBeenCalledWith(
        'tenant-a',
        expect.objectContaining({
          country,
          paymentChannel: 'USSD',
        }),
      );

      expect(tx.transaction.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              country: country ?? null,
              paymentChannel: 'USSD',
            }),
          ],
        }),
      );
    },
  );

  it('persists a canonical Africa-first payment channel from the accepted payload', async () => {
    const original = JSON.parse(event);
    const transaction = { ...original.transaction, paymentChannel: 'momo' };
    const accepted = {
      id: 'ledger', actorId: 'actor-a', status: 'PROCESSING',
      payloadHash: transactionPayloadHash({ ...transaction, paymentChannel: 'Mobile Money' }),
    };
    tx.transactionIngestion.findFirst.mockResolvedValue(accepted);
    tx.transactionIngestion.findUniqueOrThrow.mockResolvedValue(accepted);
    fetchMock.mockResolvedValue(Response.json({
      score: 20, version: 'test', explanation: 'Observed amount',
      tabularProbability: 0.2, graphProbability: null,
    }));

    await worker.process(JSON.stringify({ ...original, transaction }));

    expect(tx.transaction.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ paymentChannel: 'Mobile Money' })],
      }),
    );
  });

  it('lets an enabled rule escalate a low-risk transaction without downgrading decisions', async () => {
    const original = JSON.parse(event);
    const transaction = { ...original.transaction, paymentChannel: 'momo' };
    const accepted = {
      id: 'ledger', actorId: 'actor-a', status: 'PROCESSING',
      payloadHash: transactionPayloadHash({ ...transaction, paymentChannel: 'Mobile Money' }),
    };
    tx.transactionIngestion.findFirst.mockResolvedValue(accepted);
    tx.transactionIngestion.findUniqueOrThrow.mockResolvedValue(accepted);
    rules.evaluateForTransaction.mockResolvedValue({
      action: 'BLOCK', ruleIds: ['rule-1'], reason: 'Rule matched: High value mobile money',
    });
    fetchMock.mockResolvedValue(Response.json({
      score: 20, version: 'test', explanation: 'Observed amount',
      tabularProbability: 0.2, graphProbability: null,
    }));

    await worker.process(JSON.stringify({ ...original, transaction }));

    expect(rules.evaluateForTransaction).toHaveBeenCalledWith('tenant-a', expect.objectContaining({
      amount: '230.00', paymentChannel: 'Mobile Money', riskLevel: 'LOW', merchantId: 'merchant-a',
    }));
    expect(tx.transaction.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({
          decision: 'BLOCK', reviewStatus: 'OPEN', decisionReason: 'Rule matched: High value mobile money',
        })],
      }),
    );
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        metadata: expect.objectContaining({ appliedRules: ['rule-1'], decision: 'BLOCK' }),
      }),
    }));
  });

  it('does not score a foreign merchant', async () => {
    tx.merchant.findFirst.mockResolvedValue(null);
    await expect(worker.process(event)).rejects.toThrow('inactive or missing');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the authenticated event tenantâ€™s thresholds for routing', async () => {
    thresholds.get.mockResolvedValue({ medium: 30, high: 55 });
    fetchMock.mockResolvedValue(Response.json({
      score: 60, version: 'test', explanation: 'Observed amount',
      tabularProbability: 0.6, graphProbability: null,
    }));
    await worker.process(event);
    expect(thresholds.get).toHaveBeenCalledWith('tenant-a');
    expect(tx.escalation.create).not.toHaveBeenCalled();
  });

  it('avoids side effects after another worker wins the insert', async () => {
    tx.transaction.createMany.mockResolvedValue({ count: 0 });
    fetchMock.mockResolvedValue(Response.json({
      score: 75, version: 'test', explanation: 'Observed amount',
      tabularProbability: 0.75, graphProbability: null,
    }));
    await worker.process(event);
    expect(tx.escalation.create).not.toHaveBeenCalled();
    expect(tx.alertOutbox.create).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('retries a temporary scorer failure without persisting an unscored transaction', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    fetchMock.mockResolvedValueOnce(Response.json({
      score: 55, version: 'test', explanation: 'Observed amount',
      tabularProbability: 0.55, graphProbability: null,
    }));
    const heartbeat = jest.fn().mockResolvedValue(undefined);
    await worker.processWithRetry(event, heartbeat);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(heartbeat).toHaveBeenCalledTimes(1);
    expect(tx.transaction.createMany).toHaveBeenCalledTimes(1);
  });

  it('fails a poison message without retrying or writing', async () => {
    const heartbeat = jest.fn();
    await expect(worker.processWithRetry('invalid JSON', heartbeat)).rejects.toThrow('Invalid JSON');
    expect(heartbeat).not.toHaveBeenCalled();
    expect(tx.transaction.createMany).not.toHaveBeenCalled();
  });
  it('cannot fail a legitimate acceptance using a malformed broker envelope',async()=>{
    await expect(worker.processWithRetry(JSON.stringify({...JSON.parse(event),version:2}),jest.fn())).rejects.toThrow('Invalid transaction envelope');
    expect(tx.transactionIngestion.updateMany).not.toHaveBeenCalled();expect(tx.transaction.createMany).not.toHaveBeenCalled();
  });
  it('leaves database-outage events replayable instead of recording a scoring failure',async()=>{
    const error=Object.assign(new Error('connection unavailable'),{code:'P1001'});tx.transactionIngestion.findFirst.mockRejectedValue(error);
    await expect(worker.processWithRetry(event,jest.fn())).rejects.toBe(error);
    expect(tx.transactionIngestion.updateMany).not.toHaveBeenCalled();expect(tx.transaction.createMany).not.toHaveBeenCalled();
  });
  it('persists valid scores even if optional explanations are unavailable',async()=>{
    fetchMock.mockResolvedValue(Response.json({score:55,version:'v3',tabularProbability:.55,graphProbability:null,modelProbabilities:{lightgbm:.5,xgboost:.6,graphsage:.2},ensembleWeights:{lightgbm:.5,xgboost:.5,graphsage:0},explanationEvidence:{status:'UNAVAILABLE'},fallbackReason:'NO_PRIOR_RELATIONSHIPS'}));
    await worker.process(event);
    expect(tx.transaction.createMany).toHaveBeenCalledWith(expect.objectContaining({data:[expect.objectContaining({aiExplanation:'Model explanation unavailable.',features:expect.objectContaining({ensembleWeights:{lightgbm:.5,xgboost:.5,graphsage:0},explanationEvidence:{status:'UNAVAILABLE'}})})]}));
  });
  it('rejects malformed model weights instead of persisting unsupported scores',async()=>{
    fetchMock.mockResolvedValue(Response.json({score:55,version:'v3',tabularProbability:.55,graphProbability:null,modelProbabilities:{lightgbm:.5,xgboost:.6,graphsage:.2},ensembleWeights:{lightgbm:.8,xgboost:.8,graphsage:0}}));
    await expect(worker.process(event)).rejects.toThrow('invalid model contributions');
    expect(tx.transaction.createMany).not.toHaveBeenCalled();
  });
  it('supports an explicitly unavailable graph in a valid tabular fallback',async()=>{
    fetchMock.mockResolvedValue(Response.json({score:55,version:'v3',tabularProbability:.55,graphProbability:null,modelProbabilities:{lightgbm:.5,xgboost:.6,graphsage:null},ensembleWeights:{lightgbm:.5,xgboost:.5,graphsage:0}}));
    await worker.process(event);expect(tx.transaction.createMany).toHaveBeenCalledWith(expect.objectContaining({data:[expect.objectContaining({features:expect.objectContaining({modelProbabilities:{lightgbm:.5,xgboost:.6,graphsage:null}})})]}));
  });
  it('rejects a score that is inconsistent with its actual probabilities and weights',async()=>{
    fetchMock.mockResolvedValue(Response.json({score:95,version:'v3',tabularProbability:.55,graphProbability:null,modelProbabilities:{lightgbm:.5,xgboost:.6,graphsage:null},ensembleWeights:{lightgbm:.5,xgboost:.5,graphsage:0}}));
    await expect(worker.process(event)).rejects.toThrow('inconsistent ensemble score');expect(tx.transaction.createMany).not.toHaveBeenCalled();
  });
});

