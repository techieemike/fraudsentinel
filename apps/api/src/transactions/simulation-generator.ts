import { createHash } from 'node:crypto';
import { CORE_PAYMENT_CHANNELS } from './payment-channel';
import {
  ChannelMix,
  DEFAULT_CHANNEL_MIX,
  resolveChannelMix,
  ScenarioMix,
} from './simulation-config';
import { IngestTransactionDto } from './transaction-event';

export type { ChannelMix, ScenarioMix } from './simulation-config';

const CHANNEL_TAGS: Record<(typeof CORE_PAYMENT_CHANNELS)[number], string> = {
  'Mobile Money': 'momo',
  Card: 'card',
  'Bank Transfer': 'bank',
  USSD: 'ussd',
};

export function generateSynthetic(
  run: {
    id: string;
    sequence: number;
    createdAt: Date;
    rate: number;
    scenarioMix: ScenarioMix;
    channelMix?: ChannelMix | null;
  },
  merchantId: string,
) {
  const bytes = createHash('sha256').update(run.id + ':' + run.sequence).digest();
  const uniform = (offset: number) => (bytes.readUInt32BE(offset) + 0.5) / 4294967296;
  const weightedPick = <T extends string>(weights: Record<T, number>, keys: readonly T[], value: number) => {
    let cumulative = 0;
    return keys.find((key) => {
      cumulative += weights[key];
      return value < cumulative;
    }) ?? keys[keys.length - 1];
  };
  const scenario = weightedPick(
    run.scenarioMix,
    ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const,
    uniform(0) * 100,
  );
  const normal = Math.sqrt(-2 * Math.log(uniform(4))) * Math.cos(2 * Math.PI * uniform(8));
  const means = { LOW: 4.8, MEDIUM: 5.8, HIGH: 7.2, CRITICAL: 8.2 };
  const amount = Math.min(1000000, Math.max(1, Math.exp(means[scenario] + 0.65 * normal))).toFixed(2);
  const ring = scenario === 'HIGH' || scenario === 'CRITICAL';
  const channel = weightedPick(
    resolveChannelMix(run.channelMix ?? DEFAULT_CHANNEL_MIX),
    CORE_PAYMENT_CHANNELS,
    (createHash('sha256').update(run.id + ':' + run.sequence + ':channel').digest().readUInt32BE(0) + 0.5) / 4294967296 * 100,
  );
  const tag = CHANNEL_TAGS[channel];
  const entity = ring ? 'ring-' + (bytes[16] % 2) : 'account-' + (bytes[16] % 100);
  const uuid = Buffer.from(bytes.subarray(0, 16));
  uuid[6] = (uuid[6] & 15) | 64;
  uuid[8] = (uuid[8] & 63) | 128;
  const hex = uuid.toString('hex');
  const eventId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const input: IngestTransactionDto = {
    eventId,
    transactionRef: 'sim-' + run.id + '-' + run.sequence,
    merchantId,
    amount,
    currency: 'NGN',
    country: 'NG',
    timestamp: new Date(run.createdAt.getTime() + (run.sequence * 1000) / run.rate).toISOString(),
    synthetic: true,
    paymentChannel: channel,
    accountId: run.id + '-' + entity,
    deviceId: run.id + '-' + (ring ? 'shared-' + tag + '-device-' + (bytes[17] % 2) : tag + '-device-' + (bytes[17] % 80)),
    networkId: run.id + '-' + (ring ? 'shared-' + tag + '-network-' + (bytes[18] % 2) : tag + '-network-' + (bytes[18] % 50)),
  };
  const fraudProbability = { LOW: 0.002, MEDIUM: 0.12, HIGH: 0.7, CRITICAL: 0.9 }[scenario];
  return { input, scenario, groundTruthFraud: uniform(12) < fraudProbability };
}
