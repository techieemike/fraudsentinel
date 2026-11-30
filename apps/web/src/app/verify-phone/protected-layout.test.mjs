import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url), ts = require('typescript');
const code = ts.transpileModule(readFileSync(new URL('./layout.tsx', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
function harness(token, status = 200, role = 'VIEWER') {
  const calls = [], module = { exports: {} };
  const localRequire = name => name === 'next/headers' ? { cookies: async () => ({ get: () => token ? { value: token } : undefined }) } : name === 'next/navigation' ? { redirect: location => { throw new Error('REDIRECT:' + location); } } : require(name);
  new Function('require', 'module', 'exports', 'process', 'fetch', code)(localRequire, module, module.exports, { env: { API_INTERNAL_URL: 'http://127.0.0.1:3300' } }, async (url, options) => { calls.push({ url, ...options }); return Response.json({ user: { id: 'user', role } }, { status }); });
  return { calls, run: () => module.exports.default({ children: 'Protected verification form' }) };
}
test('missing sessions redirect before rendering the verification form', async () => {
  const h = harness(); await assert.rejects(h.run, /REDIRECT:\/$/); assert.equal(h.calls.length, 0);
});
test('expired and revoked sessions are checked against the backend and cleared through the expiry route', async () => {
  const h = harness('expired-token', 401); await assert.rejects(h.run, /REDIRECT:\/api\/auth\/session-expired/);
  assert.equal(h.calls[0].headers.Authorization, 'Bearer expired-token'); assert.equal(h.calls[0].cache, 'no-store');
});
for (const role of ['SUPER_ADMIN','ADMIN','ANALYST','MERCHANT_OWNER','VIEWER']) test(`${role}: valid backend session grants protected verification access`, async () => {
  assert.equal(await harness('valid-token', 200, role).run(), 'Protected verification form');
});
test('a backend outage does not falsely revoke a valid session or cause a redirect loop', async () => {
  await assert.rejects(harness('valid-token', 503).run, /Unable to verify your session/);
});
