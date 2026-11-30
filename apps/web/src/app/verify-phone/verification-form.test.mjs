import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = ts.createSourceFile('page.tsx', readFileSync(new URL('./page.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let handler;
function visit(node) { if (ts.isFunctionDeclaration(node) && node.name?.text === 'submit') handler = node.getText(source); ts.forEachChild(node, visit); }
visit(source); assert.ok(handler);
function harness(status, message, networkFailure = false) {
  const state = {}; const calls = [];
  const context = { phone: '+2348012345678', password: 'current-password', code: '123456',
    window: { location: { replace: value => { state.redirect = value; } } },
    setBusy: value => { state.busy = value; }, setMessage: value => { state.message = value; },
    setPassword: value => { state.password = value; }, setCode: value => { state.code = value; },
    setNeedsSignIn: value => { state.needsSignIn = value; }, setDone: value => { state.done = value; },
    fetch: async (url, options) => { calls.push({ url, ...options }); if (networkFailure) throw new Error('Network failure'); return Response.json({ message }, { status }); },
  };
  const code = ts.transpileModule(handler, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const submit = new Function(...Object.keys(context), code + '\nreturn submit;')(...Object.values(context));
  return { state, calls, run: action => submit({ preventDefault() {} }, action) };
}
test('successful confirmation clears sensitive fields and shows completion', async () => {
  const h = harness(200, 'Phone verified.'); await h.run('confirm');
  assert.equal(h.calls[0].url, '/api/auth/phone/confirm'); assert.equal(h.state.done, true);
  assert.equal(h.state.password, ''); assert.equal(h.state.code, ''); assert.equal(h.state.busy, false);
});
test('wrong current password allows retry without falsely expiring the session', async () => {
  const h = harness(401, 'Unable to verify this request.'); await h.run('request');
  assert.equal(h.state.needsSignIn, undefined); assert.equal(h.state.password, ''); assert.equal(h.state.done, undefined);
});
test('expired confirmation session requires sign-in and clears the code', async () => {
  const h = harness(401, 'Session expired. Sign in again.'); await h.run('confirm');
  assert.equal(h.state.needsSignIn, true); assert.equal(h.state.code, ''); assert.equal(h.state.done, undefined);
  assert.equal(h.state.redirect, '/api/auth/session-expired');
});
test('invalid OTP remains an actionable error rather than successful verification', async () => {
  const h = harness(400, 'Verification code is invalid or expired.'); await h.run('confirm');
  assert.match(h.state.message, /invalid or expired/); assert.equal(h.state.done, undefined); assert.equal(h.state.busy, false);
});
test('network failures clear the loading state without claiming success', async () => {
  const h = harness(200, '', true); await h.run('confirm'); assert.match(h.state.message, /Unable to reach/);
  assert.equal(h.state.busy, false); assert.equal(h.state.done, undefined);
});
