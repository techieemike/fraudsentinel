import { ConfigService } from '@nestjs/config';
import { TRANSACTION_TOPIC } from './transaction-event';

/** Explicit names permit isolated tests without consuming the live event log. */
export function streamConfiguration(config: ConfigService) {
  const topic = config.get<string>('KAFKA_TRANSACTION_TOPIC') || TRANSACTION_TOPIC;
  const deadLetterTopic = config.get<string>('KAFKA_DEAD_LETTER_TOPIC') || topic + '.dead-letter';
  const groupId = config.get<string>('KAFKA_GROUP_ID') || 'fraudsentinel-scoring-v1';
  for (const name of [topic, deadLetterTopic, groupId]) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,248}$/.test(name)) throw new Error('Invalid Kafka topic or consumer group configuration.');
  }
  if (topic === deadLetterTopic) throw new Error('The dead-letter topic must differ from the ingestion topic.');
  return { topic, deadLetterTopic, groupId };
}
