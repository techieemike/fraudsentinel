import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const { NextRequest } = require('next/server');
const code = ts.transpileModule(readFileSync(new URL('./route.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

function harness(signedIn = true, upstreamStatus = 200) {
  const calls = [];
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
      return Response.json({ kpis: {} }, { status: upstreamStatus });
    },
  );
  return { calls, GET: module.exports.GET };
}

test('analytics BFF forwards only allowlisted filters with the server-held session', async () => {
  const h = harness();
  const response = await h.GET(new NextRequest(
    'http://localhost:3001/api/transactions/analytics?channel=momo&interval=hour&riskLevel=HIGH&malicious=%2Fusers',
  ));
  assert.equal(response.status, 200);
  assert.equal(
    h.calls[0].url,
    'http://127.0.0.1:3300/api/v1/transactions/analytics?interval=hour&channel=momo&riskLevel=HIGH',
  );
  assert.equal(h.calls[0].options.headers.Authorization, 'Bearer fixture-session');
  assert.equal(h.calls[0].options.cache, 'no-store');
  assert.doesNotMatch(JSON.stringify(await response.json()), /fixture-session/);
});

test('analytics BFF requires a session and preserves upstream failures', async () => {
  assert.equal((await harness(false).GET(new NextRequest('http://localhost:3001/api/transactions/analytics'))).status, 401);
  const forbidden = harness(true, 403);
  assert.equal((await forbidden.GET(new NextRequest('http://localhost:3001/api/transactions/analytics'))).status, 403);
  assert.equal(forbidden.calls.length, 1);
});
