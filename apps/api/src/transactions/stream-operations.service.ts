import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Kafka } from 'kafkajs';
import { PrismaService } from '../prisma/prisma.service';
import { StreamMetrics } from './stream-metrics';
import { TRANSACTION_TOPIC } from './transaction-event';
import { streamConfiguration } from './stream-configuration';
import { LiveTransactionsService } from './live-transactions.service';
import { kafkaConnection } from './kafka-connection';

@Injectable()
export class StreamOperationsService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly metrics: StreamMetrics,
    private readonly live: LiveTransactionsService,
  ) {}

  async snapshot() {
    const [risk, pendingInvestigations, pendingEscalations, delivery, broker, recent, scorer] = await Promise.all([
      this.prisma.transaction.groupBy({ by: ['riskLevel'], _count: { _all: true } }),
      this.prisma.transaction.count({ where: { reviewStatus: { in: ['OPEN', 'IN_PROGRESS'] } } }),
      this.prisma.escalation.count({ where: { status: 'PENDING' } }),
      this.prisma.alertOutbox.groupBy({
        by: ['status'], where: { eventType: 'fraud.high-risk.v1' }, _count: { _all: true },
      }),
      this.lag(),
      this.live.metrics(),
      this.scorer(),
    ]);
    return { recent, risk, pendingInvestigations, pendingEscalations, delivery, lag:broker?.lag??null, consumer:broker?.consumer??null, deadLetterMessages:broker?.deadLetterMessages??null, scorer };
  }

  private async scorer(){
    const configured=this.config.get<string>('FRAUD_SCORER_URL');if(!configured)return null;
    try{const url=new URL(configured);url.pathname='/health';const key=this.config.get<string>('FRAUD_SCORER_API_KEY');const response=await fetch(url,{signal:AbortSignal.timeout(2500),headers:key?{Authorization:'Bearer '+key}:{}});if(!response.ok)return null;const result=await response.json() as {status:string;version:string;weights?:number[];fallbackWeights?:number[]};return {status:result.status,version:result.version,weights:result.weights??null,fallbackWeights:result.fallbackWeights??null};}catch{return null;}
  }

  private async lag() {
    const brokers = this.config.get<string>('KAFKA_BROKERS')?.split(',').map((value) => value.trim()).filter(Boolean);
    if (!brokers?.length) return null;
    const admin = new Kafka({
      brokers, clientId: 'fraudsentinel-operations',
      ...kafkaConnection(this.config),
      connectionTimeout: 2000, requestTimeout: 3000, retry: { retries: 0 },
    }).admin();
    try {
      const streams = streamConfiguration(this.config);
      await admin.connect();
      await admin.describeCluster();
      const [ends, commits, groups, deadLetters] = await Promise.all([
        admin.fetchTopicOffsets(streams.topic),
        admin.fetchOffsets({ groupId: streams.groupId, topics: [streams.topic] }),
        admin.describeGroups([streams.groupId]),
        admin.fetchTopicOffsets(streams.deadLetterTopic),
      ]);
      const offsets = new Map(commits[0]?.partitions.map((item) => [item.partition, item.offset]));
      const lag=ends.map(({ partition, high, low }) => {
        const commit = offsets.get(partition);
        const next = commit && BigInt(commit) > BigInt(low) ? BigInt(commit) : BigInt(low);
        const remaining = BigInt(high) - next;
        return { partition, messages: (remaining > 0n ? remaining : 0n).toString() };
      });
      return {lag,consumer:{state:groups.groups[0]?.state??'Unknown',members:groups.groups[0]?.members.length??0},deadLetterMessages:deadLetters.reduce((sum,row)=>sum+BigInt(row.high)-BigInt(row.low),0n).toString()};
    } catch {
      return null;
    } finally {
      await admin.disconnect().catch(() => undefined);
    }
  }
}
