import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const { NextRequest } = require('next/server');
const code = ts.transpileModule(readFileSync(new URL('./[action]/route.ts', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
function harness(signedIn = true, upstream) {
  const calls = []; const module = { exports: {} };
  const localRequire = name => name === 'next/headers' ? { cookies: async () => ({ get: () => signedIn ? { value: 'jwt' } : undefined }) } : require(name);
  new Function('require', 'module', 'exports', 'process', 'fetch', code)(localRequire, module, module.exports,
    { env: { API_INTERNAL_URL: 'http://127.0.0.1:3300' } }, async (url, options) => { calls.push({ url, ...options }); return upstream ? upstream() : Response.json({ message: 'Phone verified.', code: 'secret', user: { id: 'private' } }); });
  return { calls, run: (action, origin = 'http://localhost:3001') => module.exports.POST(new NextRequest(`http://localhost:3001/api/auth/phone/${action}`, {
    method: 'POST', headers: { origin }, body: JSON.stringify({ code: '123456' }),
  }), { params: Promise.resolve({ action }) }) };
}
test('phone verification requires an existing session', async () => {
  const h = harness(false); assert.equal((await h.run('request')).status, 401); assert.equal(h.calls.length, 0);
});
test('phone confirmation forwards only the current session and clears its cookie', async () => {
  const h = harness(); const response = await h.run('confirm');
  assert.equal(h.calls[0].headers.Authorization, 'Bearer jwt');
  assert.equal(h.calls[0].url, 'http://127.0.0.1:3300/api/v1/auth/phone/confirm');
  assert.deepEqual(await response.json(), { message: 'Phone verified.' });
  assert.match(response.headers.get('set-cookie'), /fs_access_token=;/);
});
test('phone verification rejects cross-origin and unknown operations', async () => {
  const h = harness(); assert.equal((await h.run('request', 'https://attacker.invalid')).status, 403);
  assert.equal((await h.run('override')).status, 404); assert.equal(h.calls.length, 0);
});
test('non-JSON backend failures are distinguished from unreachable service errors', async () => {
  const h = harness(true, () => new Response('upstream gateway error', { status: 502 }));
  const response = await h.run('confirm');
  assert.equal(response.status, 502);
  assert.match((await response.json()).message, /invalid response/);
  assert.equal(response.headers.get('set-cookie'), null);
});
test('transport failures return safe recovery instructions without clearing a session', async () => {
  const h = harness(true, () => { throw new Error('Sensitive upstream details'); });
  const response = await h.run('confirm');
  assert.equal(response.status, 502);
  assert.match((await response.json()).message, /Unable to reach/);
  assert.equal(response.headers.get('set-cookie'), null);
});
test('expired sessions retain the API status and safe error message', async () => {
  const h = harness(true, () => Response.json({ message: 'Session expired. Sign in again.' }, { status: 401 }));
  const response = await h.run('confirm');
  assert.equal(response.status, 401); assert.match((await response.json()).message, /Session expired/);
});
