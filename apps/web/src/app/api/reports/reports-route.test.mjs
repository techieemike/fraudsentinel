import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const { NextRequest } = require('next/server');

function load(file, signedIn = true, upstreamStatus = 200, exportResponse = null) {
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
      if (exportResponse) return new Response(exportResponse, { status: upstreamStatus, headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="report.csv"' } });
      return Response.json({ ok: true }, { status: upstreamStatus });
    },
  );
  return { calls, module: module.exports };
}

test('report summary BFF forwards only allowlisted filters', async () => {
  const h = load('./summary/route.ts');
  const response = await h.module.GET(new NextRequest(
    'http://localhost:3001/api/reports/summary?currency=NGN&riskLevel=HIGH&orgId=tenant-a&malicious=drop',
  ));
  assert.equal(response.status, 200);
  assert.equal(h.calls[0].url, 'http://127.0.0.1:3300/api/v1/reports/summary?currency=NGN&riskLevel=HIGH&orgId=tenant-a');
  assert.equal(h.calls[0].options.headers.Authorization, 'Bearer fixture-session');
});

test('report export BFF preserves CSV headers and never caches the download', async () => {
  const h = load('./export/route.ts', true, 200, '"Reference"\n"TX-1"\r\n');
  const response = await h.module.GET(new NextRequest(
    'http://localhost:3001/api/reports/export?from=2026-11-25T00%3A00%3A00Z&limit=500&malicious=drop',
  ));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/csv');
  assert.match(response.headers.get('content-disposition'), /report\.csv/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(await response.text(), /TX-1/);
  assert.equal(h.calls[0].url, 'http://127.0.0.1:3300/api/v1/reports/export?from=2026-11-25T00%3A00%3A00Z&limit=500');
});

test('report BFF requires a session and preserves upstream RBAC failures', async () => {
  assert.equal((await load('./summary/route.ts', false).module.GET(new NextRequest('http://localhost:3001/api/reports/summary'))).status, 401);
  const forbidden = load('./export/route.ts', true, 403, '{"message":"Forbidden"}');
  const response = await forbidden.module.GET(new NextRequest('http://localhost:3001/api/reports/export'));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});
