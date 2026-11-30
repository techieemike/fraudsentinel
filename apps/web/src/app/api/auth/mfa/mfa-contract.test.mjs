import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url), ts = require('typescript'), { NextRequest } = require('next/server');
const code = ts.transpileModule(readFileSync(new URL('./[action]/route.ts', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
function harness(role = 'VIEWER', signedIn = true, status = 200) {
  const calls = [], module = { exports: {} };
  const localRequire = name => name === 'next/headers' ? { cookies: async () => ({ get: () => signedIn ? { value: 'restricted-challenge' } : undefined }) } : require(name);
  new Function('require','module','exports','process','fetch',code)(localRequire,module,module.exports,{ env: { API_INTERNAL_URL: 'http://127.0.0.1:3300' } },async (url, options) => { calls.push({ url, ...options }); return Response.json({ accessToken: 'verified-mfa-jwt', user: { role, orgId: role === 'SUPER_ADMIN' ? null : 'a' } }, { status }); });
  return { calls, run: (action = 'verify', body = { code: '123456' }, origin = 'http://localhost:3001') => module.exports.POST(new NextRequest('http://localhost:3001/api/auth/mfa/' + action, { method: 'POST', headers: { origin }, body: JSON.stringify(body) }), { params: Promise.resolve({ action }) }) };
}
for (const [role,destination] of Object.entries({ SUPER_ADMIN: '/dashboard', ADMIN: '/tenant', ANALYST: '/analyst', MERCHANT_OWNER: '/merchant', VIEWER: '/viewer' })) {
  test(role + ': MFA proof sets an HTTP-only operational session and correct dashboard redirect', async () => {
    const h = harness(role), response = await h.run(); assert.equal(response.status,200); const result = await response.json(); assert.equal(result.destination,destination); assert.equal(result.accessToken,undefined);
    assert.match(response.headers.get('set-cookie'), /fs_access_token=verified-mfa-jwt/); assert.match(response.headers.get('set-cookie'), /HttpOnly/);
    assert.deepEqual(JSON.parse(h.calls[0].body), { code: '123456', challenge: 'restricted-challenge' }); assert.equal(h.calls[0].headers.Authorization,undefined);
  });
}
test('missing or expired restricted session cannot complete MFA', async () => { const h = harness('VIEWER',false); assert.equal((await h.run()).status,401); assert.equal(h.calls.length,0); });
test('cross-origin MFA and client-supplied challenge are rejected', async () => { const h=harness(); assert.equal((await h.run('verify',{},'https://attacker.invalid')).status,403); assert.equal((await h.run('verify',{ code: '123456', challenge: 'spoof' })).status,400); assert.equal(h.calls.length,0); });
test('failed MFA never creates an operational cookie', async () => { const response=await harness('VIEWER',true,401).run(); assert.equal(response.status,401); assert.equal(response.headers.get('set-cookie'),null); });
const loginCode = ts.transpileModule(readFileSync(new URL('../login/route.ts', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
for (const mode of ['ENROLL','LOGIN']) test('password validation grants only a restricted '+mode+' cookie', async () => {
  const module={exports:{}}; new Function('require','module','exports','process','fetch',loginCode)(require,module,module.exports,{env:{API_INTERNAL_URL:'http://127.0.0.1:3300'}},async()=>Response.json({mfaRequired:true,mode,challenge:'a'.repeat(43),expiresIn:300}));
  const response=await module.exports.POST(new Request('http://localhost:3001/api/auth/login',{method:'POST',headers:{origin:'http://localhost:3001'},body:JSON.stringify({identifier:'person@example.com',password:'password'})}));
  const result=await response.json(); assert.equal(result.mode,mode); assert.equal(result.challenge,undefined); assert.equal(result.destination,undefined); const cookie=response.headers.get('set-cookie'); assert.match(cookie,/fs_mfa=/); assert.match(cookie,/Path=\/api\/auth\/mfa/); assert.doesNotMatch(cookie,/fs_access_token=[^;]/);
});
