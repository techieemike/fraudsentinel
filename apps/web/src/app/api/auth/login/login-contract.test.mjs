import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const code = ts.transpileModule(readFileSync(new URL('./route.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
function harness(role = 'VIEWER', status = 200) {
  const calls = []; const module = { exports: {} };
  new Function('require', 'module', 'exports', 'process', 'fetch', code)(require, module, module.exports,
    { env: { API_INTERNAL_URL: 'http://127.0.0.1:3300', NODE_ENV: 'test' } },
    async (url, options) => { calls.push({ url, ...options }); return Response.json({ accessToken: 'test-jwt', user: { role, orgId: role === 'SUPER_ADMIN' ? null : 'tenant-a' } }, { status }); });
  return { calls, run: (body, origin = 'http://localhost:3001') => module.exports.POST(new Request('http://localhost:3001/api/auth/login', {
    method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })) };
}
for (const [role, destination] of Object.entries({ SUPER_ADMIN: '/dashboard', ADMIN: '/tenant', ANALYST: '/analyst', MERCHANT_OWNER: '/merchant', VIEWER: '/viewer' })) {
  for (const identifier of ['person@example.com', '+2348012345678']) {
    test(`${role}: forwards identifier and preserves ${destination} redirect`, async () => {
      const h = harness(role); const response = await h.run({ identifier, password: 'same-password' });
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(h.calls[0].body), { identifier, password: 'same-password' });
      const result = await response.json(); assert.equal(result.destination, destination);
      assert.equal(result.accessToken, undefined);
      assert.match(response.headers.get('set-cookie'), /HttpOnly/i);
    });
  }
}
test('legacy email clients remain supported', async () => {
  const h = harness(); await h.run({ email: 'person@example.com', password: 'password' });
  assert.equal(JSON.parse(h.calls[0].body).identifier, 'person@example.com');
});
test('conflicting fields and invalid identifier types are rejected', async () => {
  for (const body of [{ email: 'person@example.com', identifier: '+2348012345678', password: 'password' },
    { identifier: 123, password: 'password' }, { identifier: '', password: 'password' }]) {
    const h = harness(); assert.equal((await h.run(body)).status, 400); assert.equal(h.calls.length, 0);
  }
});
test('authentication failures expose a generic message', async () => {
  const h = harness('VIEWER', 401); const response = await h.run({ identifier: '+2348012345678', password: 'incorrect' });
  assert.equal(response.status, 401); assert.deepEqual(await response.json(), { message: 'Login failed. Please check your credentials.' });
});
test('cross-origin login is blocked', async () => {
  const h = harness(); assert.equal((await h.run({ identifier: 'person@example.com', password: 'password' }, 'https://attacker.invalid')).status, 403);
  assert.equal(h.calls.length, 0);
});
