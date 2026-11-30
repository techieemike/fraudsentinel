import { ConfigService } from '@nestjs/config';
import { streamConfiguration } from './stream-configuration';
describe('streamConfiguration', () => {
  it('preserves the versioned application defaults', () => { expect(streamConfiguration(new ConfigService())).toEqual({ topic:'fraudsentinel.transactions.v1',deadLetterTopic:'fraudsentinel.transactions.v1.dead-letter',groupId:'fraudsentinel-scoring-v1' }); });
  it('uses isolated names consistently', () => { expect(streamConfiguration(new ConfigService({ KAFKA_TRANSACTION_TOPIC:'fraudsentinel.integration.test',KAFKA_GROUP_ID:'test-group' }))).toEqual({ topic:'fraudsentinel.integration.test',deadLetterTopic:'fraudsentinel.integration.test.dead-letter',groupId:'test-group' }); });
  it.each(['../topic','bad topic','__internal',''])('rejects invalid explicit names where nonempty (%s)', value => { if(value) expect(()=>streamConfiguration(new ConfigService({ KAFKA_TRANSACTION_TOPIC:value }))).toThrow(); });
  it('does not allow dead letters to loop into ingestion', () => { expect(()=>streamConfiguration(new ConfigService({ KAFKA_TRANSACTION_TOPIC:'same',KAFKA_DEAD_LETTER_TOPIC:'same' }))).toThrow(); });
});
