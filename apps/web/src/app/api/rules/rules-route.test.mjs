import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const { NextRequest } = require('next/server');

function load(file, signedIn = true, upstreamStatus = 200) {
  const calls = [];
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'process', 'fetch', code)(
    (name) => name === 'next/headers'
      ? { cookies: async () => ({ get: () => signedIn ? { value: 'fixture-session' } : undefined }) }
      : require(name),
    module,
    module.exports,
    { env: { API_INTERNAL_URL: 'http://127.0.0.1:3300/' } },
    async (url, options) => {
      calls.push({ url, options });
      return Response.json({ ok: true }, { status: upstreamStatus });
    },
  );
  return { calls, module: module.exports };
}

test('rules BFF forwards allowlisted query fields with the server-held session', async () => {
  const h = load('./route.ts');
  const response = await h.module.GET(new NextRequest(
    'http://localhost:3001/api/rules?orgId=tenant-a&enabled=true&malicious=../../admin',
  ));
  assert.equal(response.status, 200);
  assert.equal(h.calls[0].url, 'http://127.0.0.1:3300/api/v1/rules?orgId=tenant-a&enabled=true');
  assert.equal(h.calls[0].options.headers.Authorization, 'Bearer fixture-session');
  assert.equal(h.calls[0].options.cache, 'no-store');
});

test('rules BFF strips unknown body fields on create', async () => {
  const h = load('./route.ts');
  const response = await h.module.POST(new NextRequest('http://localhost:3001/api/rules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Block momo', match: 'ALL', conditions: [{ field: 'paymentChannel', operator: 'eq', value: 'Mobile Money' }],
      action: 'BLOCK', enabled: true, priority: 10, createdById: 'spoofed', orgId: 'tenant-b',
    }),
  }));
  assert.equal(response.status, 200);
  const body = JSON.parse(h.calls[0].options.body);
  assert.equal(body.createdById, undefined);
  assert.equal(body.orgId, 'tenant-b');
  assert.equal(body.action, 'BLOCK');
});

test('rule test BFF rejects a missing session and preserves upstream RBAC failures', async () => {
  assert.equal((await load('./test/route.ts', false).module.POST(new NextRequest(
    'http://localhost:3001/api/rules/test', { method: 'POST', body: '{}' },
  ))).status, 401);
  const forbidden = load('./test/route.ts', true, 403);
  const response = await forbidden.module.POST(new NextRequest('http://localhost:3001/api/rules/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ match: 'ALL', conditions: [], sample: {}, injected: true }),
  }));
  assert.equal(response.status, 403);
  assert.equal(JSON.parse(forbidden.calls[0].options.body).injected, undefined);
});

test('rule update BFF validates the identifier and forwards only editable fields', async () => {
  const h = load('./[id]/route.ts');
  assert.equal((await h.module.PATCH(new NextRequest('http://localhost:3001/api/rules/%2Fetc', {
    method: 'PATCH', body: '{}',
  }), { params: Promise.resolve({ id: '/etc' }) })).status, 400);

  const valid = load('./[id]/route.ts');
  const response = await valid.module.PATCH(new NextRequest('http://localhost:3001/api/rules/rule-1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: false, version: 99, orgId: 'tenant-b' }),
  }), { params: Promise.resolve({ id: 'rule-1' }) });
  assert.equal(response.status, 200);
  assert.equal(valid.calls[0].url, 'http://127.0.0.1:3300/api/v1/rules/rule-1');
  assert.deepEqual(JSON.parse(valid.calls[0].options.body), { enabled: false });
});
