import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url), ts = require('typescript');
const source = ts.createSourceFile('audit-browser.tsx', readFileSync(new URL('./audit-browser.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let handler;
function visit(node) { if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'loadAuditLogs') handler = node.initializer.arguments[0].getText(source); ts.forEachChild(node, visit); } visit(source); assert.ok(handler);
async function run(tenant, filters, category = 'ALL', page = 2) {
  const calls = [], state = {};
  const context = { tenant, appliedFilters: filters, category, page, requestVersion: { current: 0 },
    setLoading() {}, setError: value => state.error = value, setOrganisations() {}, setRecords: value => state.records = value, setPagination() {}, setSelectedRecordId() {},
    window: { location: { replace: value => state.redirect = value } },
    fetch: async url => { calls.push(url); return Response.json(url === '/api/auth/me' ? { user: { role: tenant ? 'ADMIN' : 'SUPER_ADMIN', orgId: tenant ? 'tenant-a' : null } } : url === '/api/tenants' ? { tenants: [{ id: 'tenant-a', name: 'Tenant A' }] } : { data: [], pagination: { total: 0 } }); },
  };
  const code = ts.transpileModule('const run = ' + handler, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  await new Function(...Object.keys(context), code + '; return run();')(...Object.values(context));
  return { calls, state, query: new URL(calls.at(-1), 'http://localhost').searchParams };
}
test('platform audit controls forward organisation, actor, action, date and pagination filters', async () => {
  const h = await run(false, { orgId: 'tenant-a', actorId: 'actor', action: 'USER_UPDATED', from: '2026-01-01', to: '2026-01-31', search: 'query' });
  assert.equal(h.query.get('orgId'), 'tenant-a'); assert.equal(h.query.get('actorId'), 'actor'); assert.equal(h.query.get('page'), '2');
  assert.equal(h.query.get('from'), '2026-01-01'); assert.equal(h.query.get('action'), 'USER_UPDATED'); assert.equal(h.query.has('category'), false);
});
test('platform-level events use explicit scope instead of a fabricated organisation', async () => {
  const h = await run(false, { orgId: 'PLATFORM' }); assert.equal(h.query.get('scope'), 'PLATFORM'); assert.equal(h.query.has('orgId'), false);
});
test('tenant interface has no cross-organisation selector or organisation API request', async () => {
  const h = await run(true, { orgId: 'other-tenant', actorId: 'actor' }, 'TRANSACTION', 1);
  assert.equal(h.calls.includes('/api/tenants'), false); assert.equal(h.query.has('orgId'), false); assert.equal(h.query.get('category'), 'TRANSACTION'); assert.equal(h.state.redirect, undefined);
});
