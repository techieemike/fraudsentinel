import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const summary = {
  generatedAt: '2026-11-25T12:00:00Z',
  scope: { platformAggregate: false, orgId: 'tenant-a' },
  window: { from: '2026-11-25T00:00:00Z', to: '2026-11-25T12:00:00Z' },
  definitions: { flagged: 'Flagged = decision <> ALLOW.', amounts: 'Amounts stay per currency.' },
  totals: { transactions: 12, flagged: 3, unflagged: 9 },
  byCurrency: { NGN: { transactions: 12, flagged: 3, amount: '125000.50' } },
  groups: [{ currency: 'NGN', risk: 'HIGH', decision: 'REVIEW', count: 3, amount: '125000.50' }],
  channels: [{ channel: 'Mobile Money', count: 8, flagged: 2 }],
};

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
  new Function('module', 'exports', transpile('./report-contract.ts'))(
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

function harness(role) {
  const code = transpile('./report-management.tsx');
  const requests = [];
  const downloads = [];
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
    if (/^\.\/report-contract$/.test(name)) return loadContract();
    return require(name);
  };
  const document = {
    body: { appendChild() {} },
    createElement() {
      return {
        href: '',
        download: '',
        click() { downloads.push({ href: this.href, download: this.download }); },
        remove() {},
      };
    },
  };
  new Function('require', 'module', 'exports', 'fetch', 'window', 'document', 'URL', code)(
    dependency,
    module,
    module.exports,
    async (url, options) => {
      requests.push({ url, options });
      if (String(url).includes('/api/tenants')) {
        return Response.json({ tenants: [{ id: 'tenant-a', name: 'Tenant A' }] });
      }
      if (String(url).includes('/api/reports/export')) {
        return new Response('"Reference"\n"TX-1"\r\n', {
          status: 200,
          headers: {
            'Content-Type': 'text/csv',
            'Content-Disposition': 'attachment; filename="report.csv"',
          },
        });
      }
      return Response.json(summary);
    },
    { location: { replace() {} } },
    document,
    { createObjectURL: () => 'blob:fixture', revokeObjectURL() {} },
  );
  return {
    cells,
    requests,
    downloads,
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

async function flush() {
  await new Promise(setImmediate);
  await new Promise(setImmediate);
}

test('report contract mirrors the seeded export permission and keeps currencies separate', () => {
  const contract = loadContract();
  assert.equal(contract.canExportReports('SUPER_ADMIN'), true);
  assert.equal(contract.canExportReports('ADMIN'), true);
  assert.equal(contract.canExportReports('ANALYST'), false);
  assert.equal(contract.canExportReports('VIEWER'), false);
  assert.equal(contract.canExportReports('MERCHANT_OWNER'), false);
  assert.equal(contract.percentage(3, 12), '25.00%');
  assert.equal(contract.percentage(0, 0), '0.00%');
  assert.deepEqual(contract.currencyList(summary).map(([code]) => code), ['NGN']);
});

test('administrators see database-scoped summaries and bounded CSV export', async () => {
  const h = harness('ADMIN');
  h.cells[1] = 'tenant-a';
  h.cells[2] = '2026-11-25T00:00';
  h.cells[3] = '2026-11-25T12:00';
  h.cells[4] = 'ngn';
  h.cells[5] = 'HIGH';
  h.cells[8] = '5000';
  const tree = await h.settle();
  const html = renderToStaticMarkup(tree);

  assert.match(html, /Reports/);
  assert.match(html, /Tenant: tenant-a/);
  assert.match(html, /Mobile Money/);
  assert.match(html, /Flagged = decision &lt;&gt; ALLOW/);
  assert.match(html, /Download CSV/);
  assert.ok(h.requests.some((request) => {
    const url = String(request.url);
    return url.startsWith('/api/reports/summary?') && url.includes('currency=NGN') && url.includes('riskLevel=HIGH') && url.includes('orgId=tenant-a');
  }));

  const form = walk(tree, (node) => node.type === 'form' && node.props['aria-label'] === 'Report filters and export');
  assert.ok(form);
  await form.props.onSubmit({ preventDefault() {} });
  await flush();
  const exportRequest = h.requests.find((request) => String(request.url).includes('/api/reports/export'));
  assert.ok(exportRequest);
  assert.match(String(exportRequest.url), /currency=NGN/);
  assert.match(String(exportRequest.url), /limit=5000/);
  assert.deepEqual(h.downloads, [{ href: 'blob:fixture', download: 'report.csv' }]);
});

test('non-administrators can read reports but cannot export them', async () => {
  for (const role of ['ANALYST', 'VIEWER', 'MERCHANT_OWNER']) {
    const h = harness(role);
    const tree = await h.settle();
    const html = renderToStaticMarkup(tree);
    assert.match(html, /Mobile Money/);
    assert.doesNotMatch(html, /Download CSV/);
    assert.match(html, /CSV export requires an administrator role/);

    const form = walk(tree, (node) => node.type === 'form' && node.props['aria-label'] === 'Report filters and export');
    await form.props.onSubmit({ preventDefault() {} });
    await flush();
    assert.equal(h.requests.some((request) => String(request.url).includes('/api/reports/export')), false);
    assert.deepEqual(h.downloads, []);
  }
});

test('super administrators can narrow the platform aggregate to a tenant', async () => {
  const h = harness('SUPER_ADMIN');
  h.cells[1] = 'tenant-a';
  const tree = await h.settle();
  const html = renderToStaticMarkup(tree);
  assert.match(html, /Report organisation/);
  assert.match(html, /Tenant: tenant-a/);
  assert.match(html, /Download CSV/);
  assert.ok(h.requests.some((request) => String(request.url).includes('orgId=tenant-a')));
});
