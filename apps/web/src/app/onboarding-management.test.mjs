import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url), ts = require('typescript'), React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const code = ts.transpileModule(readFileSync(new URL('./onboarding-management.tsx', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
function walk(node, predicate) { if (!node || typeof node !== 'object') return; if (predicate(node)) return node; for (const child of React.Children.toArray(node.props?.children)) { const found = walk(child, predicate); if (found) return found; } }
function harness(platform, canDecide = true) {
  const cells = [], calls = []; let cursor = 0, effect;
  const applicant = { id: 'application', stage: 'PENDING_PLATFORM_APPROVAL', role: 'ADMIN', organizationName: 'Tenant A', applicant: { name: 'Additional Administrator', email: 'candidate@example.invalid', phone: '+15555555555' }, emailVerified: true, phoneVerified: true, mfaEnabled: true, requestedBy: { name: 'Requesting Tenant Admin' }, invitationId: 'invitation', invitationKind: 'TEAM', canDecide };
  const localRequire = name => name === 'react' ? { ...React, useState(initial) { const index = cursor++; if (!(index in cells)) cells[index] = initial; return [cells[index], value => { cells[index] = typeof value === 'function' ? value(cells[index]) : value; }]; }, useCallback: fn => fn, useEffect: fn => { effect = fn; } } : name === 'next/link' ? { default: props => React.createElement('a', props) } : require(name);
  const module = { exports: {} };
  new Function('require','module','exports','fetch','window',code)(localRequire,module,module.exports,async (url, options) => {
    calls.push({ url, ...options });
    return Response.json(options?.body ? { expiresAt: '2026-11-22T12:00:00Z' } : url.includes('/applications?') ? { data: [applicant], pagination: { totalPages: 1 } } : url.endsWith('mfa-reset-requests') ? [] : { data: [], pagination: { totalPages: 1 } });
  }, { location: { assign() {} } });
  function render() { cursor = 0; return module.exports.default({ platform }); }
  async function flush() { await new Promise(setImmediate); await new Promise(setImmediate); return render(); }
  return { calls, cells, render, async load() { render(); effect(); return flush(); }, flush };
}
test('platform onboarding has three named sections and no tenant-creation or tenant-invitation selector', () => {
  const h = harness(true), tree = h.render(), html = renderToStaticMarkup(tree);
  assert.deepEqual(React.Children.toArray(tree.props.children).filter(child => child?.type === 'section').map(child => child.props['aria-labelledby']), ['invitation-section-title','approval-section-title','recovery-section-title']);
  for (const title of ['Platform Invitations','Platform Approval Queue','MFA Recovery']) assert.ok(html.includes(title));
  assert.ok(html.includes('href="/dashboard#organisations"')); assert.ok(html.includes('A different authorised SUPER_ADMIN'));
  assert.ok(!html.includes('Existing organisation')); assert.ok(!html.includes('<option value="ADMIN"')); assert.ok(!html.includes('Create Organisation'));
});
test('platform invitation submission fixes SUPER_ADMIN and omits organisation even with stale role state', async () => {
  const h = harness(true); h.render(); h.cells[1] = 'ADMIN';
  let tree = h.render();
  for (const [type,value] of [['text','Platform Candidate'],['email','candidate@example.invalid'],['tel','+15555555555']]) { walk(tree,node=>node.type==='input' && node.props.type===type).props.onChange({target:{value}}); tree=h.render(); }
  walk(tree,node=>node.type==='form').props.onSubmit({preventDefault(){}}); await h.flush();
  const request = h.calls.find(call=>call.method==='POST'); const body=JSON.parse(request.body);
  assert.equal(body.role,'SUPER_ADMIN'); assert.equal('orgId' in body,false); assert.equal(h.calls.some(call=>call.url==='/api/tenants'),false);
});
test('tenant onboarding still supports ADMIN invitations without organisation input', async () => {
  const h=harness(false); let tree=h.render(); const html=renderToStaticMarkup(tree); assert.ok(html.includes('<option value="ADMIN"')); assert.ok(!html.includes('Existing organisation'));
  walk(tree,node=>node.type==='select' && node.props.value==='ANALYST').props.onChange({target:{value:'ADMIN'}}); tree=h.render();
  walk(tree,node=>node.type==='select' && node.props.value==='INDIVIDUAL').props.onChange({target:{value:'TEAM'}}); tree=h.render();
  walk(tree,node=>node.type==='form').props.onSubmit({preventDefault(){}}); await h.flush(); const body=JSON.parse(h.calls.find(call=>call.method==='POST').body);
  assert.equal(body.role,'ADMIN'); assert.equal('orgId' in body,false);
});
test('platform pending queue displays applicant, organisation, requester and verification, with existing filters', async () => {
  const h=harness(true); const tree=await h.load(), html=renderToStaticMarkup(tree);
  for (const value of ['Additional Administrator','Tenant A','Requesting Tenant Admin','Email verified','Phone verified','MFA enabled','PENDING','APPROVED','REJECTED']) assert.ok(html.includes(value),value);
  assert.ok(walk(tree,node=>node.type==='button' && node.props.children==='Approve'));
  walk(tree,node=>node.type==='button' && node.props.children==='APPROVED').props.onClick(); await h.load(); assert.ok(h.calls.some(call=>call.url.includes('state=APPROVED')));
});
test('a privileged application with canDecide=false exposes no approval actions', async () => {
  const tree=await harness(true,false).load(); assert.equal(walk(tree,node=>node.type==='button' && node.props.children==='Approve'),undefined); assert.ok(renderToStaticMarkup(tree).includes('Requires an authorised independent platform administrator.'));
});

