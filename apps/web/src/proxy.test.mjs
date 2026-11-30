import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url), ts = require('typescript');
const { NextRequest } = require('next/server');
const code = ts.transpileModule(readFileSync(new URL('./proxy.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function harness(status = 200, role = 'VIEWER', unavailable = false) {
  const calls = [], module = { exports: {} };
  new Function('require', 'module', 'exports', 'process', 'fetch', code)(require, module, module.exports,
    { env: { API_INTERNAL_URL: 'http://127.0.0.1:3300', NODE_ENV: 'test' } }, async (url, options) => { calls.push({ url, ...options }); if (unavailable) throw new Error('Transport unavailable'); return Response.json({ user: { id: 'user', role } }, { status }); });
  return { calls, config: module.exports.config, run: token => module.exports.proxy(new NextRequest('http://localhost:3001/verify-phone', { headers: token ? { cookie: 'fs_access_token=' + token } : {} })) };
}
test('guard matches only the protected verification path and redirects absent sessions before rendering', async () => {
  const h = harness(); assert.deepEqual(h.config.matcher, ['/verify-phone/:path*']);
  const response = await h.run(); assert.equal(response.status, 307); assert.equal(new URL(response.headers.get('location')).pathname, '/'); assert.equal(h.calls.length, 0);
});
test('invalid or expired sessions clear the root cookie before redirecting', async () => {
  const h = harness(401); const response = await h.run('expired'); assert.equal(response.status, 307);
  assert.match(response.headers.get('set-cookie'), /Max-Age=0/); assert.match(response.headers.get('set-cookie'), /Path=\//);
  assert.equal(new URL(response.headers.get('location')).pathname, '/api/auth/session-expired');
});
for (const role of ['SUPER_ADMIN','ADMIN','ANALYST','MERCHANT_OWNER','VIEWER']) test(`${role}: guard trusts backend session validation, not cookie presence or an eight-minute timer`, async () => {
  const h = harness(200, role); const response = await h.run('valid'); assert.equal(response.headers.get('x-middleware-next'), '1');
  assert.equal(h.calls[0].headers.Authorization, 'Bearer valid'); assert.equal(h.calls[0].cache, 'no-store');
});
test('backend outage fails closed without deleting a still-valid cookie', async () => {
  for (const h of [harness(503), harness(200, 'VIEWER', true)]) {
    const response = await h.run('valid'); assert.equal(response.status, 503); assert.equal(response.headers.get('set-cookie'), null);
  }
});
