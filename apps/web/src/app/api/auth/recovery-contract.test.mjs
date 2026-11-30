import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const { NextRequest, NextResponse } = require('next/server');
const source = readFileSync(new URL('./[recovery]/route.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
function harness(status = 200) {
  const calls = [];
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'process', 'fetch', code)(require, module, module.exports,
    { env: { API_INTERNAL_URL: 'http://127.0.0.1:3300' } },
    async (url, options) => { calls.push({ url, options }); return Response.json({ message: 'Safe message', token: 'never-return-this', user: { id: 'private' } }, { status }); });
  async function run(operation, origin = 'http://localhost:3001') {
    return module.exports.POST(new NextRequest(`http://localhost:3001/api/auth/${operation}`, {
      method: 'POST', headers: { origin }, body: JSON.stringify({ email: 'a@example.com' }),
    }), { params: Promise.resolve({ recovery: operation }) });
  }
  return { run, calls };
}
test('forgot proxy uses configured API and exposes only the safe message', async () => {
  const h = harness(); const response = await h.run('forgot-password');
  assert.equal(h.calls[0].url, 'http://127.0.0.1:3300/api/v1/auth/forgot-password');
  assert.deepEqual(await response.json(), { message: 'Safe message' });
  assert.equal(response.headers.get('cache-control'), 'no-store');
});
test('successful reset clears the browser session cookie', async () => {
  const h = harness(); const response = await h.run('reset-password');
  assert.match(response.headers.get('set-cookie'), /fs_access_token=;/);
});
test('failed reset preserves validation status and does not clear the cookie', async () => {
  const h = harness(400); const response = await h.run('reset-password');
  assert.equal(response.status, 400); assert.equal(response.headers.get('set-cookie'), null);
});
test('cross-origin recovery is rejected before reaching the backend', async () => {
  const h = harness(); assert.equal((await h.run('forgot-password', 'https://attacker.invalid')).status, 403);
  assert.equal(h.calls.length, 0);
});
test('unknown auth operations cannot be forwarded', async () => {
  const h = harness(); assert.equal((await h.run('delete-users')).status, 404); assert.equal(h.calls.length, 0);
});
