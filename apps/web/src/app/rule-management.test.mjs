import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function transpile(file) {
  return ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
}

function loadContract() {
  const module = { exports: {} };
  new Function('module', 'exports', transpile('./rule-management-contract.ts'))(
    module,
    module.exports,
  );
  return module.exports;
}

function walk(node, predicate) {
  if (!node || typeof node !== 'object') return;
  if (predicate(node)) return node;
  for (const child of React.Children.toArray(node.props?.children)) {
    const found = walk(child, predicate);
    if (found) return found;
  }
}

function text(node) {
  return typeof node === 'string'
    ? node
    : React.Children.toArray(node?.props?.children).map(text).join('');
}

function harness(role) {
  const code = transpile('./rule-management.tsx');
  const requests = [];
  const cells = [];
  let cursor = 0;
  let previous;
  const effects = [];
  const module = { exports: {} };
  const dependency = (name) => {
    if (name === 'react') {
      return {
        ...React,
        useState(initial) {
          const index = cursor++;
          if (!(index in cells)) cells[index] = initial;
          return [cells[index], (value) => { cells[index] = typeof value === 'function' ? value(cells[index]) : value; }];
        },
        useEffect(fn, deps) {
          if (JSON.stringify(previous) !== JSON.stringify(deps)) {
            previous = deps;
            effects.push(fn);
          }
        },
      };
    }
    if (/^\.\/rule-management-contract$/.test(name)) return loadContract();
    return require(name);
  };
  new Function('require', 'module', 'exports', 'fetch', 'window', code)(
    dependency,
    module,
    module.exports,
    async (url, options) => {
      requests.push({ url, options });
      if (String(url).includes('/api/tenants')) return Response.json({ tenants: [{ id: 'tenant-a', name: 'Tenant A' }] });
      if (options?.method === 'POST' && String(url).includes('/api/rules/test')) {
        return Response.json({ mode: 'DRY_RUN', matched: true, simulatedAction: 'BLOCK', observed: { amount: 25000 }, audit: 'No writes.' });
      }
      return Response.json({ scope: { platformAggregate: false, orgId: 'tenant-a' }, rules: [{
        id: 'rule-1', orgId: 'tenant-a', name: 'Large momo', description: null, priority: 10,
        match: 'ALL', conditions: [{ field: 'amount', operator: 'gte', value: 10000 }], action: 'REVIEW',
        enabled: true, version: 1, updatedAt: '2026-11-26T00:00:00Z',
      }] });
    },
    { location: { replace() {} } },
  );
  return {
    cells,
    requests,
    render() { cursor = 0; return module.exports.default({ role }); },
    async settle() {
      this.render();
      for (const effect of effects.splice(0)) await effect();
      await new Promise(setImmediate);
      await new Promise(setImmediate);
      return this.render();
    },
  };
}

test('rule contract mirrors the seeded least-privilege permissions', () => {
  const contract = loadContract();
  assert.equal(contract.canManageRules('ADMIN'), true);
  assert.equal(contract.canManageRules('ANALYST'), false);
  assert.equal(contract.canTestRules('ANALYST'), true);
  assert.equal(contract.canTestRules('VIEWER'), false);
  assert.deepEqual(contract.parseConditionValue('amount', 'gte', '25000'), 25000);
  assert.deepEqual(contract.parseConditionValue('paymentChannel', 'in', 'momo, card'), ['momo', 'card']);
  assert.equal(contract.describeCondition({ field: 'riskLevel', operator: 'eq', value: 'HIGH' }), 'riskLevel eq HIGH');
  assert.ok(contract.parseSample('[]').error);
  assert.deepEqual(contract.parseSample('{"amount":10}').sample, { amount: 10 });
});

test('administrators see rule editing and can enable or disable a rule', async () => {
  const h = harness('ADMIN');
  let tree = await h.settle();
  const html = renderToStaticMarkup(tree);
  assert.match(html, /Rule editor/);
  assert.match(html, /Dry-run test mode/);
  assert.match(html, /Large momo/);
  const toggle = walk(tree, (node) => node.type === 'button' && text(node) === 'Disable');
  assert.ok(toggle);
  await toggle.props.onClick();
  await new Promise(setImmediate);
  await h.settle();
  const patch = h.requests.find((request) => request.options?.method === 'PATCH');
  assert.equal(patch.url, '/api/rules/rule-1');
  assert.deepEqual(JSON.parse(patch.options.body), { enabled: false });
});

test('analysts can dry-run rules but cannot edit them, and viewers are read-only', async () => {
  const analyst = await harness('ANALYST').settle();
  const analystHtml = renderToStaticMarkup(analyst);
  assert.doesNotMatch(analystHtml, /Rule editor/);
  assert.match(analystHtml, /Dry-run test mode/);

  const viewer = await harness('VIEWER').settle();
  const viewerHtml = renderToStaticMarkup(viewer);
  assert.doesNotMatch(viewerHtml, /Rule editor/);
  assert.doesNotMatch(viewerHtml, /Dry-run test mode/);
  assert.match(viewerHtml, /Large momo/);
});

test('dry-run test sends the parsed sample and never writes a rule', async () => {
  const h = harness('SUPER_ADMIN');
  const tree = await h.settle();
  assert.match(renderToStaticMarkup(tree), /Rule organisation/);
  const form = walk(tree, (node) => node.type === 'form' && node.props['aria-label'] === 'Rule test mode');
  await form.props.onSubmit({ preventDefault() {} });
  await new Promise(setImmediate);
  const test = h.requests.find((request) => String(request.url).includes('/api/rules/test'));
  assert.ok(test);
  const body = JSON.parse(test.options.body);
  assert.equal(body.sample.amount, '25000');
  assert.equal(body.action, 'REVIEW');
  assert.equal(body.conditions[0].value, 10000);
  assert.equal(h.requests.some((request) => request.options?.method === 'POST' && String(request.url).endsWith('/api/rules')), false);
});
