import { Injectable, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Kafka, Producer } from 'kafkajs';
import { TransactionEvent, TRANSACTION_TOPIC } from './transaction-event';
import { TransactionPublisher } from './transaction-ingestion.service';
import { StreamMetrics } from './stream-metrics';
import { streamConfiguration } from './stream-configuration';
import { kafkaConnection } from './kafka-connection';

@Injectable()
export class KafkaTransactionPublisher implements TransactionPublisher, OnModuleDestroy {
  private readonly producer?: Producer;
  private connection?: Promise<void>;
  private readonly topic: string;

  constructor(config: ConfigService, private readonly metrics: StreamMetrics) {
    this.topic = streamConfiguration(config).topic;
    const brokers = config.get<string>('KAFKA_BROKERS')?.split(',').map((broker) => broker.trim()).filter(Boolean);
    if (brokers?.length) {
      this.producer = new Kafka({ clientId: 'fraudsentinel-api', brokers,...kafkaConnection(config) }).producer({
        idempotent: true,
        allowAutoTopicCreation: false,
        maxInFlightRequests: 5,
        retry: { retries: 5 },
      });
    }
  }

  async publish(event: TransactionEvent): Promise<void> {
    if (!this.producer) {
      throw new ServiceUnavailableException('Transaction ingestion is unavailable.');
    }

    try {
      this.connection ??= this.producer.connect().catch((error: unknown) => {
        this.connection = undefined;
        throw error;
      });
      await this.connection;
      await this.producer.send({
        topic: this.topic,
        acks: -1,
        messages: [{
          key: JSON.stringify([event.orgId, event.transaction.transactionRef]),
          value: JSON.stringify(event),
        }],
      });
      this.metrics.add('published');
    } catch {
      throw new ServiceUnavailableException('Unable to publish the transaction. Retry with the same event ID.');
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.connection?.catch(() => undefined);
    await this.producer?.disconnect();
  }
}
