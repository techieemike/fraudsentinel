import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const { FRAUDSENTINEL_TOKEN: token, FRAUDSENTINEL_MERCHANT_ID: merchantId } = process.env;
const api = new URL(process.env.FRAUDSENTINEL_API ?? 'http://localhost:3300/api/v1/');
if (!['localhost', '127.0.0.1', '[::1]'].includes(api.hostname) || api.pathname !== '/api/v1/') {
  throw new Error('The simulator requires a local API URL ending in /api/v1/.');
}
if (!token || !merchantId) {
  throw new Error('Set FRAUDSENTINEL_TOKEN and FRAUDSENTINEL_MERCHANT_ID for a synthetic test tenant.');
}

const [countArg = '100', rateArg = '10', prevalenceArg = '0.02', seedArg = '42'] = process.argv.slice(2);
const [count, rate, prevalence, seed] = [countArg, rateArg, prevalenceArg, seedArg].map(Number);
if (!Number.isSafeInteger(count) || count < 1 || count > 1000 ||
    !Number.isFinite(rate) || rate <= 0 || rate > 25 ||
    !Number.isFinite(prevalence) || prevalence < 0 || prevalence > 1 ||
    !Number.isInteger(seed) || seed < 1 || seed > 0xffffffff) {
  throw new Error('Expected count 1–1000, rate up to 25/sec, prevalence 0–1, and a positive 32-bit seed.');
}

let randomState = seed;
function random() {
  randomState ^= randomState << 13;
  randomState ^= randomState >>> 17;
  randomState ^= randomState << 5;
  return (randomState >>> 0) / 0x100000000;
}

const run = randomUUID();
const labelsPath = process.env.FRAUDSENTINEL_LABELS_PATH;
for (let index = 0; index < count; index++) {
  const started = performance.now();
  const fraud = random() < prevalence;
  const account = Math.floor(random() * 60);
  const scenario = fraud ? (random() < 0.65 ? 'shared-device-ring' : 'amount-anomaly') : 'purchase';
  const coordinated = scenario === 'shared-device-ring';
  const eventId = randomUUID();
  const transactionRef = `demo-${run}-${index}`;
  const response = await fetch(new URL('transactions', api), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eventId,
      merchantId,
      transactionRef,
      timestamp: new Date().toISOString(),
      amount: (scenario === 'amount-anomaly' ? 7500 + random() * 5000 :
        coordinated ? 450 + random() * 1800 : 5 + random() ** 3 * 900).toFixed(2),
      accountId: `${run}-account-${account}`,
      deviceId: `${run}-device-${coordinated ? 'ring' : account}`,
      networkId: `${run}-network-${coordinated ? 'ring' : Math.floor(account / 3)}`,
      currency: 'NGN',
      synthetic: true,
    }),
  });
  if (response.status !== 202) {
    throw new Error(`Ingestion returned HTTP ${response.status} after ${index} accepted transactions.`);
  }
  const groundTruth = JSON.stringify({ run, eventId, transactionRef, fraud, scenario });
  if (labelsPath) await appendFile(labelsPath, groundTruth + "\n", { encoding: 'utf8' });
  console.log(JSON.stringify({ run, accepted: index + 1, eventId }));
  await delay(Math.max(0, 1000 / rate - (performance.now() - started)));
}
