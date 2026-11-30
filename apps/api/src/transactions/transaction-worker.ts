import { buildHistoricalComparisons } from './historical-comparisons';
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Role } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { isUUID, validateSync } from 'class-validator';
import { Consumer, Kafka, Producer } from 'kafkajs';
import { PrismaService } from '../prisma/prisma.service';
import { classifyFraudRisk } from './fraud-risk-classification';
import { RiskThresholdsService } from './risk-thresholds.service';
import { IngestTransactionDto, TRANSACTION_TOPIC, TransactionEvent } from './transaction-event';
import { StreamMetrics } from './stream-metrics';
import { setTimeout as delay } from 'node:timers/promises';
import { streamConfiguration } from './stream-configuration';
import { transactionPayloadHash } from './transaction-payload';
import { canonicalPaymentChannel } from './payment-channel';
import { queueNotification } from '../notifications/notification-events';
import { processingActor } from './processing-actor';
import { kafkaConnection } from './kafka-connection';
import { RulesService } from '../rules/rules.service';

class InvalidEvent extends Error {}
class ProcessingExhausted extends Error {}

@Injectable()
export class TransactionWorker implements OnModuleInit, OnModuleDestroy {
  private consumer?: Consumer;
  private deadLetterProducer?: Producer;
  private stopping=false;
  private recoveryTimer?:ReturnType<typeof setTimeout>;
  private recovery?:Promise<void>;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly thresholds: RiskThresholdsService,
    private readonly rules: RulesService,
    private readonly metrics: StreamMetrics,
  ) {}

  async onModuleInit() {
    if (this.config.get('KAFKA_WORKER_ENABLED') !== 'true') return;
    this.stopping=false;
    const brokers = (this.config.get<string>('KAFKA_BROKERS') ?? '').split(',').map((item) => item.trim()).filter(Boolean);
    if (!brokers.length || !this.config.get('FRAUD_SCORER_URL')) {
      throw new Error('Kafka worker requires KAFKA_BROKERS and FRAUD_SCORER_URL.');
    }
    if(this.config.get('NODE_ENV')==='production'&&(this.config.get<string>('FRAUD_SCORER_API_KEY')?.length??0)<32)throw new Error('Production scoring requires a service authentication key.');
    const kafka = new Kafka({ brokers, clientId: 'fraudsentinel-worker',...kafkaConnection(this.config) });
    const streams = streamConfiguration(this.config);
    this.consumer = kafka.consumer({ groupId: streams.groupId, allowAutoTopicCreation: false });
    this.consumer.on(this.consumer.events.CRASH,({payload})=>{if(!payload.restart)this.scheduleRecovery();});
    this.deadLetterProducer = kafka.producer({ allowAutoTopicCreation: false });
    await this.deadLetterProducer.connect();
    await this.consumer.connect();
    await this.consumer.subscribe({ topic: streams.topic, fromBeginning: true });
    if(this.stopping){await this.consumer.disconnect();await this.deadLetterProducer.disconnect();return;}
    await this.consumer.run({
      autoCommit: false,
      partitionsConsumedConcurrently: 3,
      eachMessage: async ({ topic, partition, message, heartbeat }) => {
        try {
          await this.processWithRetry(message.value?.toString() ?? '', heartbeat);
        } catch (error) {
          if (!(error instanceof InvalidEvent) && !(error instanceof ProcessingExhausted)) throw error;
          await this.deadLetterProducer!.send({
            topic: streams.deadLetterTopic,
            acks: -1,
            messages: [{
              key: `${topic}:${partition}:${message.offset}`,
              value: JSON.stringify({ topic, partition, offset: message.offset, reason: error.message }),
            }],
          });
        }
        await this.consumer!.commitOffsets([
          { topic, partition, offset: (BigInt(message.offset) + 1n).toString() },
        ]);
      },
    });
  }

  async onModuleDestroy() {
    this.stopping=true;clearTimeout(this.recoveryTimer);this.recoveryTimer=undefined;
    await this.recovery?.catch(()=>undefined);
    await this.consumer?.disconnect();
    await this.deadLetterProducer?.disconnect();
  }

  private scheduleRecovery(){
    if(this.stopping||this.recoveryTimer)return;
    this.recoveryTimer=setTimeout(()=>{this.recoveryTimer=undefined;this.recovery=this.recover().catch(()=>{this.scheduleRecovery();});},1000);
  }
  private async recover(){
    await this.consumer?.disconnect().catch(()=>undefined);await this.deadLetterProducer?.disconnect().catch(()=>undefined);
    if(!this.stopping)await this.onModuleInit();
  }

  async processWithRetry(value: string, heartbeat: () => Promise<void>) {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.process(value);
        return;
      } catch (error) {
        this.metrics.add('errors');
        const databaseCode=(error as {code?:string;errorCode?:string}).code??(error as {errorCode?:string}).errorCode;
        // Infrastructure loss is replayable, not a poisoned/scoring-failed event.
        // Leave its offset uncommitted and let consumer supervision reconnect.
        if(['P1001','P1002','P1008','P1017','P2024','P2028'].includes(databaseCode??''))throw error;
        if (error instanceof InvalidEvent || attempt >= 2) {
          // A database outage must not result in committing a terminal failure
          // before its durable processing state can be recorded.
          await this.recordFailure(value, error instanceof InvalidEvent ? 'INVALID_EVENT' : 'SCORING_FAILED');
          if (error instanceof InvalidEvent) throw error;
          throw new ProcessingExhausted('Processing failed after bounded retries');
        }
        this.metrics.add('retries');
        await heartbeat();
        await delay(250 * 2 ** attempt);
      }
    }
  }

  private async recordFailure(value: string, code: string) {
    let event: TransactionEvent;
    try { event = JSON.parse(value); } catch { return; }
    if (event?.type!=='transaction.received'||event.version!==1||!isUUID(event?.transaction?.eventId ?? '') || typeof event.orgId !== 'string') return;
    let hash: string; try { hash = transactionPayloadHash(event.transaction); } catch { return; }
    const row = await this.prisma.transactionIngestion.findFirst({ where: { orgId: event.orgId, eventId: event.transaction.eventId },include:{simulationRun:{select:{requestedById:true}}} });
    // Untrusted broker traffic cannot mark a different accepted payload failed.
    if (!row || (row.actorId??row.simulationRun?.requestedById) !== event.actorId || row.payloadHash !== hash) return;
    await this.prisma.$transaction(async tx => {
      const changed = await tx.transactionIngestion.updateMany({ where: { id: row.id, status: { not: 'SCORED' } }, data: { status: 'FAILED', errorCode: code, failedAt: new Date() } });
      if (changed.count) await tx.auditLog.create({ data: { orgId: row.orgId, userId: event.actorId, action: 'TRANSACTION_PROCESSING_FAILED', entity: 'TransactionIngestion', entityId: row.id, metadata: { eventId: row.eventId, code } } });
    });
  }

  async process(value: string) {
    const started = performance.now();
    let event: TransactionEvent;
    try {
      event = JSON.parse(value);
    } catch {
      throw new InvalidEvent('Invalid JSON');
    }
    if (!event || event.type !== 'transaction.received' || event.version !== 1 ||
        typeof event.orgId !== 'string' || !event.orgId ||
        typeof event.actorId !== 'string' || !event.actorId ||
        !event.transaction || typeof event.transaction !== 'object' || Array.isArray(event.transaction)) {
      throw new InvalidEvent('Invalid transaction envelope');
    }
    const input = plainToInstance(IngestTransactionDto, event.transaction);
    if (validateSync(input, { whitelist: true, forbidNonWhitelisted: true }).length) {
      throw new InvalidEvent('Invalid transaction payload');
    }
    const ingestion = await this.prisma.transactionIngestion.findFirst({ where: { orgId: event.orgId, eventId: input.eventId } });
    if (!ingestion || ingestion.payloadHash !== transactionPayloadHash(input)) throw new InvalidEvent('Event does not match durable acceptance');
    if (ingestion.status === 'SCORED' || ingestion.status === 'FAILED') return;
    const merchantScope = { id: input.merchantId, orgId: event.orgId, isActive: true, org: { isActive: true } };
    const [merchant, actor] = await Promise.all([
      this.prisma.merchant.findFirst({ where: merchantScope, select: { id: true } }),
      processingActor(this.prisma,{...ingestion,orgId:event.orgId},event.actorId),
    ]);
    if (!merchant || !actor) throw new InvalidEvent('Tenant, merchant, or actor is inactive or missing authorization');
    await this.prisma.transactionIngestion.updateMany({ where: { id: ingestion.id, status: { in: ['ACCEPTED', 'PROCESSING'] } }, data: { status: 'PROCESSING', attempts: { increment: 1 }, processingStartedAt: new Date(), errorCode: null } });

    const identity = { orgId: event.orgId, transactionRef: input.transactionRef };
    const existingTransaction = await this.prisma.transaction.findFirst({ where: identity, select: { id: true, idempotencyKey: true } });
    if (existingTransaction) {
      if (existingTransaction.idempotencyKey !== input.eventId) throw new InvalidEvent('Conflicting transaction identity');
      await this.prisma.transactionIngestion.updateMany({ where: { id: ingestion.id, status: { not: 'SCORED' } }, data: { status: 'SCORED', transactionId: existingTransaction.id, scoredAt: new Date(), errorCode: null } });
      return;
    }

    const transactionTimestamp = new Date(input.timestamp);
    const historyScope = {
      orgId: event.orgId,
      currency: input.currency,
      transactionTimestamp: { lt: transactionTimestamp },
      ...(input.synthetic === true
        ? { rawPayload: { path: ['synthetic'], equals: true } }
        : { OR: [
            { rawPayload: { equals: Prisma.DbNull } },
            { rawPayload: { path: ['synthetic'], equals: false } },
          ] }),
    };
    const entities = {
      ...(input.accountId && { accountId: input.accountId }),
      ...(input.deviceId && { deviceId: input.deviceId }),
      ...(input.networkId && { networkId: input.networkId }),
    };
    const relations: [string, Prisma.TransactionWhereInput][] = [
      ['merchant', { merchantId: merchant.id }],
      ...Object.entries(entities).map(([key, value]): [string, Prisma.TransactionWhereInput] => [
        key, { rawPayload: { path: [key], equals: value } },
      ]),
    ];
    const graph = Object.fromEntries(await Promise.all(relations.map(async ([relation, scope]) => {
      const rows = await this.prisma.transaction.findMany({
        where: { AND: [historyScope, scope] },
        orderBy: [{ transactionTimestamp: 'desc' }, { id: 'desc' }],
        take: 5,
        select: { amount: true },
      });
      return [relation, rows.map(({ amount }) => amount.toString())] as const;
    })));
    const historicalComparisons = buildHistoricalComparisons(Number(input.amount), input.currency, graph);
    const inferenceStarted = performance.now();
    const response = await fetch(this.config.getOrThrow<string>('FRAUD_SCORER_URL'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',...(this.config.get<string>('FRAUD_SCORER_API_KEY')?{Authorization:'Bearer '+this.config.get<string>('FRAUD_SCORER_API_KEY')}:{}) },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        orgId: event.orgId, merchantId: input.merchantId, transactionRef: input.transactionRef,
        amount: input.amount, currency: input.currency, timestamp: input.timestamp,
        graph,
      }),
    });
    if (!response.ok) throw new Error('Scoring service rejected the request.');
    const prediction = await response.json() as {
      score: number;
      version: string;
      explanation: string;
      tabularProbability: number;
      graphProbability: number | null;
      explanationEvidence?: Prisma.InputJsonObject;
      explanationMs?: number;
      modelProbabilities?: Record<string,number|null>;
      ensembleWeights?: Record<string,number>;
      fallbackReason?: string | null;
      inputFeatures?: Record<string,number>;
      modelInferenceMs?: Record<string,number|null>;
      inferenceMs?: number;
    };
    const inferenceMs = performance.now() - inferenceStarted;
    this.metrics.add('inferenceCalls');
    this.metrics.add('inferenceMs', inferenceMs);
    const thresholds = await this.thresholds.get(event.orgId);
    const riskLevel = classifyFraudRisk(prediction.score, thresholds);
    const payload = ingestion.payload && typeof ingestion.payload === 'object'
      ? ingestion.payload as Record<string, unknown>
      : {};
    const ruleOutcome = await this.rules.evaluateForTransaction(event.orgId, {
      amount: input.amount,
      currency: input.currency,
      paymentChannel: canonicalPaymentChannel(input.paymentChannel) ?? undefined,
      country: input.country,
      merchantId: input.merchantId,
      riskScore: prediction.score,
      riskLevel,
    });
    const decision = ruleOutcome.action ?? (riskLevel === 'LOW' ? 'ALLOW' : 'REVIEW');
    const decisionReason = ruleOutcome.reason ?? `Model risk level ${riskLevel}`;
    const reviewStatus = decision === 'ALLOW' ? 'CLOSED' : 'OPEN';
    if (typeof prediction.version !== 'string' || !prediction.version ||
        !isProbability(prediction.tabularProbability) ||
        (prediction.graphProbability !== null && !isProbability(prediction.graphProbability))) {
      throw new Error('Scoring service returned an invalid prediction.');
    }
    const explanation = typeof prediction.explanation === 'string' && prediction.explanation.trim()
      ? prediction.explanation.slice(0,10000) : 'Model explanation unavailable.';
    const structured = prediction.modelProbabilities !== undefined;
    const probabilities=prediction.modelProbabilities;
    const validModels=!!probabilities&&Object.keys(probabilities).length===3&&isProbability(probabilities.lightgbm as number)&&isProbability(probabilities.xgboost as number)&&(probabilities.graphsage===null&&prediction.graphProbability===null||isProbability(probabilities.graphsage as number));
    if (structured && (!validModels || !validProbabilities(prediction.ensembleWeights) || (prediction.graphProbability===null&&prediction.ensembleWeights!.graphsage!==0) ||
        Math.abs(Object.values(prediction.ensembleWeights!).reduce((sum,value)=>sum+value,0)-1)>1e-6)) {
      throw new Error('Scoring service returned invalid model contributions.');
    }
    if(structured&&Math.abs(Object.entries(prediction.ensembleWeights!).reduce((sum,[name,weight])=>sum+weight*(probabilities![name]??0),0)-prediction.score/100)>1e-6)throw new Error('Scoring service returned an inconsistent ensemble score.');
    const modelEvidence: Prisma.InputJsonObject = structured ? {
      modelProbabilities: prediction.modelProbabilities!, ensembleWeights: prediction.ensembleWeights!,
      fallbackReason: prediction.fallbackReason ?? null,
      inputFeatures: prediction.inputFeatures ?? {}, modelInferenceMs: prediction.modelInferenceMs ?? {},
      modelInferenceTotalMs: prediction.inferenceMs ?? null,
      explanationEvidence: prediction.explanationEvidence ?? {status:'UNAVAILABLE'},
    } : {};

    const inserted = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe('SELECT id FROM public."TransactionIngestion" WHERE id=$1 FOR UPDATE', ingestion.id);
      const current = await tx.transactionIngestion.findUniqueOrThrow({ where: { id: ingestion.id } });
      if (current.status === 'SCORED' || current.status === 'FAILED') return false;
      const merchant = await tx.merchant.findFirst({
        where: merchantScope,
        select: { id: true },
      });
      const actor = await processingActor(tx,{...ingestion,orgId:event.orgId},event.actorId);
      if (!merchant || !actor) throw new InvalidEvent('Tenant, merchant, or actor is inactive or missing authorization');
      const inserted = await tx.transaction.createMany({
        skipDuplicates: true,
        data: [{
          ...identity,
          merchantId: merchant.id,
          idempotencyKey: input.eventId,
          amount: new Prisma.Decimal(input.amount),
          currency: input.currency,
          paymentChannel: canonicalPaymentChannel(input.paymentChannel) ?? null,
          country: input.country ?? null,
          transactionTimestamp,
          rawPayload: { synthetic: input.synthetic === true, ...entities,...(ingestion.simulationRunId?{simulationRunId:ingestion.simulationRunId,syntheticScenario:ingestion.syntheticScenario,syntheticGroundTruthFraud:ingestion.syntheticGroundTruthFraud}:{}) },
          features: {
            ...modelEvidence,
            tabularProbability: prediction.tabularProbability,
            graphProbability: prediction.graphProbability,
            historicalComparisons,
            graphNeighbors: Object.fromEntries(
              Object.entries(graph).map(([relation, neighbors]) => [relation, neighbors.length]),
            ),
          },
          riskLevel,
          riskScore: prediction.score,
          modelVersion: prediction.version,
          aiExplanation: explanation,
          decision,
          decisionReason,
          reviewStatus,
        }],
      });
      if (!inserted.count) {
        const existing = await tx.transaction.findUniqueOrThrow({ where: { orgId_transactionRef: identity }, select: { id: true } });
        await tx.transactionIngestion.update({ where: { id: ingestion.id }, data: { status: 'SCORED', transactionId: existing.id, scoredAt: new Date(), errorCode: null } });
        return false;
      }
      const transaction = await tx.transaction.findUniqueOrThrow({
        where: { orgId_transactionRef: identity },
        select: { id: true },
      });
      if (riskLevel === 'HIGH' || riskLevel === 'CRITICAL') {
        await queueNotification(tx,event.orgId,transaction.id,{type:riskLevel==='CRITICAL'?'CRITICAL_PREDICTION':'HIGH_PREDICTION',eventKey:'prediction:'+transaction.id});
        await tx.alertOutbox.create({
          data: {
            orgId: event.orgId, eventType: 'fraud.high-risk.v1', aggregateId: transaction.id,
            payload: {
              transactionId: transaction.id,
              eventId: input.eventId, synthetic: input.synthetic === true, riskLevel,
            },
          },
        });
      }
      await tx.auditLog.create({
        data: {
          orgId: event.orgId, userId: actor.id, action: 'TRANSACTION_SCORED',
          entity: 'Transaction', entityId: transaction.id,
          metadata: { eventId: input.eventId, riskLevel, score: prediction.score, modelVersion: prediction.version, thresholds: { ...thresholds }, decision, decisionReason, appliedRules: ruleOutcome.ruleIds },
        },
      });
      await tx.transactionIngestion.update({ where: { id: ingestion.id }, data: { status: 'SCORED', transactionId: transaction.id, scoredAt: new Date(), errorCode: null, processingMs: performance.now() - started, inferenceMs, explanationMs: typeof prediction.explanationMs==='number' && Number.isFinite(prediction.explanationMs) && prediction.explanationMs>=0 ? prediction.explanationMs : null } });
      return true;
    });
    if (inserted) {
      this.metrics.add('completed');
      this.metrics.add('processingMs', performance.now() - started);
    }
  }
}

function isProbability(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

function validProbabilities(values?: Record<string,number>): boolean {
  return !!values && ['lightgbm','xgboost','graphsage'].every(key=>isProbability(values[key])) && Object.keys(values).length===3;
}
