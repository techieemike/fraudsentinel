import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const api = new URL(process.env.FRAUDSENTINEL_TEST_API ?? 'http://127.0.0.1:3300/api/v1/');
const token = process.env.FRAUDSENTINEL_TEST_TOKEN;
const merchantId = process.env.FRAUDSENTINEL_TEST_MERCHANT_ID;
if (api.origin !== 'http://127.0.0.1:3300' || api.pathname !== '/api/v1/' || !token || !merchantId) {
  throw new Error('Use the isolated API at 127.0.0.1:3300 with a provisioned test token and merchant.');
}

const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const event = {
  eventId: randomUUID(), transactionRef: `isolated-replay-${randomUUID()}`, merchantId,
  amount: '240.00', currency: 'NGN', timestamp: new Date().toISOString(), synthetic: true,
};

async function publish() {
  const response = await fetch(new URL('transactions', api), {
    method: 'POST', headers, body: JSON.stringify(event), signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 202, 'ingestion failed');
}

async function read() {
  const url = new URL('transactions', api);
  url.searchParams.set('search', event.transactionRef);
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200);
  const result = await response.json();
  return result.data.filter((record) => record.transactionRef === event.transactionRef);
}

await Promise.all([publish(), publish()]);
let rows = [];
for (let attempt = 0; attempt < 30; attempt++) {
  rows = await read();
  if (rows.length) break;
  await delay(1000);
}
assert.equal(rows.length, 1, 'transaction must appear exactly once');
assert.ok(Number.isFinite(rows[0].riskScore));
assert.ok(rows[0].modelVersion);
assert.ok(rows[0].aiExplanation);
const expected = {
  LOW: ['ALLOW', 'CLOSED', 0],
  MEDIUM: ['REVIEW', 'OPEN', 0],
  HIGH: ['REVIEW', 'ESCALATED', 1],
}[rows[0].riskLevel];
assert.ok(expected);
assert.deepEqual([rows[0].decision, rows[0].reviewStatus, rows[0].escalations.length], expected);
await publish();
await delay(2000);
assert.deepEqual((await read()).map((record) => record.id), [rows[0].id]);
console.log(JSON.stringify({ eventId: event.eventId, riskLevel: rows[0].riskLevel, rowCount: 1 }));
