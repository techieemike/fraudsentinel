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
  const helper = { exports: {} };
  new Function('module', 'exports', transpile('./transaction-analytics-contract.ts'))(
    helper,
    helper.exports,
  );
  return helper.exports;
}

async function flush() {
  await new Promise(setImmediate);
  await new Promise(setImmediate);
}

function walk(node, predicate) {
  if (!node || typeof node !== 'object') return undefined;
  if (predicate(node)) return node;
  for (const child of React.Children.toArray(node.props?.children)) {
    const found = walk(child, predicate);
    if (found) return found;
  }
  return undefined;
}

function load(cells = [], fetchMock = async () => Response.json({}), options = {}) {
  let cursor = 0;
  const effects = [];
  const module = { exports: {} };
  const dependency = (name) => {
    if (name === 'react') {
      return {
        ...React,
        useEffect(fn) {
          if (options.runEffects) effects.push(fn);
        },
        useState(initial) {
          const index = cursor++;
          if (!(index in cells)) cells[index] = initial;
          return [cells[index], (value) => { cells[index] = typeof value === 'function' ? value(cells[index]) : value; }];
        },
      };
    }
    if (/^\.\/transaction-analytics-contract$/.test(name)) return loadContract();
    if (/^\.\/report-contract$/.test(name)) {
      const contract = { exports: {} };
      new Function('module', 'exports', transpile('./report-contract.ts'))(contract, contract.exports);
      return contract.exports;
    }
    return require(name);
  };
  const downloads = [];
  const document = options.document ?? {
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
  const url = options.URL ?? { createObjectURL: () => 'blob:fixture', revokeObjectURL() {} };
  new Function(
    'require', 'module', 'exports', 'fetch', 'window', 'document', 'URL', 'setInterval', 'clearInterval',
    transpile('./transaction-analytics.tsx'),
  )(
    dependency,
    module,
    module.exports,
    fetchMock,
    options.window ?? { location: { replace() {} } },
    document,
    url,
    options.setInterval ?? (() => 1),
    options.clearInterval ?? (() => {}),
  );
  return {
    cells,
    downloads,
    render(props) { cursor = 0; return module.exports.default(props ?? {}); },
    async settle() {
      this.render();
      for (const effect of effects.splice(0)) await effect();
      await flush();
      return this.render();
    },
  };
}

function fixture() {
  return {
    generatedAt: '2026-11-25T00:00:00.000Z',
    scope: { platformAggregate: false, orgId: 'tenant-a', merchantIds: null },
    filters: {
      from: null, to: null, interval: 'hour', channel: null, riskLevel: null,
      merchantId: null, currency: null, provenance: null,
    },
    definitions: {
      flagged: 'Persisted decision is REVIEW or BLOCK; ALLOW is unflagged.',
      confirmedFraud: 'No verified real-world outcome labels exist.',
      rateBasis: 'Rates use verified labels only.',
    },
    kpis: {
      totalTransactions: 5,
      transactionsToday: 1,
      flagged: 2,
      unflagged: 3,
      flaggedPercentage: 40,
      reviewed: 1,
      unreviewed: 4,
      low: 2,
      medium: 0,
      high: 1,
      critical: 1,
      unclassified: 1,
      synthetic: 4,
      nonSynthetic: 1,
      unmarked: 0,
      confirmedFraud: null,
      confirmedFalsePositives: null,
      confirmedFraudRate: null,
      falsePositiveRate: null,
      amountAtRiskByCurrency: { NGN: '1000.00', USD: '20.00' },
    },
    channels: [{
      channel: 'Mobile Money', LOW: 2, MEDIUM: 0, HIGH: 1, CRITICAL: 1,
      UNCLASSIFIED: 1, flagged: 2, unflagged: 2, confirmedFraud: 0, total: 4,
      percentageOfTotal: 80, flaggedPercentage: 50,
      valueByCurrency: { NGN: '1000.00', USD: '20.00' },
    }],
    riskSeries: {
      interval: 'hour',
      buckets: [
        { bucket: '2026-11-25T00:00:00.000Z', LOW: 2, MEDIUM: 0, HIGH: 0, CRITICAL: 0, UNCLASSIFIED: 0, total: 2 },
        { bucket: '2026-11-25T01:00:00.000Z', LOW: 0, MEDIUM: 0, HIGH: 1, CRITICAL: 1, UNCLASSIFIED: 0, total: 2 },
        { bucket: '2026-11-25T02:00:00.000Z', LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0, UNCLASSIFIED: 0, total: 0 },
      ],
      totals: { LOW: 2, MEDIUM: 0, HIGH: 1, CRITICAL: 1, UNCLASSIFIED: 0 },
      emptyIntervals: 1,
    },
    riskDistribution: { LOW: 2, MEDIUM: 0, HIGH: 1, CRITICAL: 1, UNCLASSIFIED: 1 },
    merchantCounts: [{ merchantId: 'merchant-a', merchant: 'Acme', count: 5 }],
    currencyTotals: [{ currency: 'NGN', count: 4, totalValue: '1000.00' }],
    processingStatuses: [{ status: 'BLOCK', count: 2 }],
    reviewStatuses: [{ status: 'OPEN', count: 4 }],
    investigations: { pendingEscalations: 1, approvedEscalations: 0, rejectedEscalations: 0, resolvedEscalations: 0 },
    outcomes: { source: null, labelledTransactions: 0, truePositives: 0, falsePositives: 0, trueNegatives: 0, falseNegatives: 0 },
    reconciliation: {
      total: 5, riskClassificationSum: 5, channelSum: 5, flaggedPlusUnflagged: 5,
      reviewedPlusUnreviewed: 5, riskSeriesTotal: 4, consistent: true,
    },
  };
}

function renderAnalytics(cells) {
  cells[5] = fixture();
  cells[7] = false;
  return renderToStaticMarkup(load(cells).render({}));
}

test('risk graph uses the mandated green/yellow/orange/red palette', () => {
  const contract = loadContract();
  assert.deepEqual(contract.RISK_COLOURS, {
    LOW: '#34d399',
    MEDIUM: '#fbbf24',
    HIGH: '#f97316',
    CRITICAL: '#f87171',
  });
});

test('range presets select the required interval for 24h, 7d, 30d and 90d', () => {
  const contract = loadContract();
  const now = new Date('2026-11-25T12:00:00.000Z');
  assert.equal(contract.rangePreset('24h', now).interval, 'hour');
  assert.equal(contract.rangePreset('7d', now).interval, 'day');
  assert.equal(contract.rangePreset('30d', now).interval, 'day');
  assert.equal(contract.rangePreset('90d', now).interval, 'week');
  assert.match(contract.rangePreset('24h', now).from, /^2026-11-24T/);
});

test('trend geometry plots one point per bucket with exact hover titles', () => {
  const contract = loadContract();
  const buckets = fixture().riskSeries.buckets;
  const geometry = contract.buildTrendGeometry(buckets, contract.RISK_LEVELS, 720, 240, 'hour');
  assert.equal(geometry.lines.length, 4);
  for (const line of geometry.lines) {
    assert.equal(line.points.split(' ').length, buckets.length);
  }
  assert.equal(geometry.peak, 2);
  assert.ok(geometry.yTicks.includes(0));
  assert.ok(geometry.xTicks.length <= 6);
  assert.match(geometry.xTicks[0].label, /^\d{2}:\d{2}$/);
  assert.equal(geometry.markers.length, 12);
  assert.ok(geometry.markers.some((marker) => marker.title === '2026-11-25T01:00:00.000Z · HIGH: 1 transactions'));
  assert.ok(geometry.markers.some((marker) => marker.title === '2026-11-25T02:00:00.000Z · CRITICAL: 0 transactions'));
});

test('currency summary keeps currencies separate instead of adding incompatible amounts', () => {
  const contract = loadContract();
  const summary = contract.currencySummary({ NGN: '1000.00', USD: '20.00' });
  assert.match(summary, /NGN 1,000\.00/);
  assert.match(summary, /USD 20\.00/);
  assert.doesNotMatch(summary, /1,020/);
});

test('analytics panel renders authoritative aggregates without inventing confirmed fraud', () => {
  const html = renderAnalytics([]);
  assert.match(html, /Transaction Risk Distribution Over Time/);
  assert.match(html, /Mobile Money/);
  assert.match(html, /NGN 1,000\.00/);
  assert.match(html, /USD 20\.00/);
  assert.match(html, /no verified labels/);
  assert.match(html, /polyline/);
  assert.match(html, /empty intervals shown as zero/);
  assert.match(html, /2026-11-25T01:00:00\.000Z · HIGH: 1 transactions/);
  assert.match(html, /Synthetic \/ real/);
  assert.match(html, /Acme/);
  assert.doesNotMatch(html, /undefined|NaN/);
});

test('analytics panel exposes all backend scoping filters and four toggles', () => {
  const html = renderAnalytics([]);
  for (const label of [
    'Analytics range preset', 'Analytics channel', 'Analytics merchant', 'Analytics currency',
    'Analytics provenance', 'Analytics risk filter', 'Analytics interval', 'Analytics from',
    'Analytics to', 'Analytics auto refresh',
  ]) {
    assert.ok(html.includes(label), `missing ${label}`);
  }
  for (const level of ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']) {
    assert.ok(html.includes(`aria-label="Toggle ${level} series"`));
  }
  assert.doesNotMatch(html, />UNCLASSIFIED</);
});

test('only administrators are offered the authorised CSV export', async () => {
  for (const [role, visible] of [['ADMIN', true], ['ANALYST', false], ['VIEWER', false], ['MERCHANT_OWNER', false], ['SUPER_ADMIN', true]]) {
    const requests = [];
    const harness = load([], async (url) => {
      requests.push(String(url));
      if (String(url).includes('/api/auth/me')) return Response.json({ user: { role } });
      if (String(url).includes('/api/reports/export')) {
        return new Response('"Reference"\r\n', { status: 200, headers: { 'Content-Disposition': 'attachment; filename="analytics.csv"' } });
      }
      return Response.json(fixture());
    }, { runEffects: true });
    const tree = await harness.settle();
    const html = renderToStaticMarkup(tree);
    assert.equal(/Download authorised CSV/.test(html), visible, role);

    if (!visible) continue;
    const button = walk(tree, (node) => node.type === 'button' && /Download authorised CSV/.test(JSON.stringify(node.props.children)));
    assert.ok(button, role);
    await button.props.onClick();
    await flush();
    assert.ok(requests.some((url) => url.startsWith('/api/reports/export?')));
    assert.deepEqual(harness.downloads, [{ href: 'blob:fixture', download: 'analytics.csv' }]);
  }
});

test('fixed channel view collapses non-core channels and reconciles to the dashboard total', () => {
  const contract = loadContract();
  const rows = contract.buildChannelRows([
    {
      channel: 'Mobile Money', LOW: 2, MEDIUM: 0, HIGH: 1, CRITICAL: 1,
      UNCLASSIFIED: 0, flagged: 2, unflagged: 2, confirmedFraud: 1, total: 4,
      percentageOfTotal: 57.14, flaggedPercentage: 50,
      valueByCurrency: { NGN: '1000.00' },
    },
    {
      channel: 'Crypto', LOW: 1, MEDIUM: 0, HIGH: 0, CRITICAL: 0,
      UNCLASSIFIED: 0, flagged: 0, unflagged: 1, confirmedFraud: 0, total: 1,
      percentageOfTotal: 14.29, flaggedPercentage: 0,
      valueByCurrency: { USD: '10.00' },
    },
    {
      channel: 'unknown', LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0,
      UNCLASSIFIED: 2, flagged: 1, unflagged: 1, confirmedFraud: 0, total: 2,
      percentageOfTotal: 28.57, flaggedPercentage: 50,
      valueByCurrency: { NGN: '50.00' },
    },
  ], 7, true);

  assert.deepEqual(rows.map((row) => row.channel), [
    'Mobile Money', 'Card', 'Bank Transfer', 'USSD', 'Other / unknown',
  ]);
  assert.equal(rows[0].total, 4);
  assert.equal(rows[0].confirmedFraud, 1);
  assert.equal(rows[4].total, 3);
  assert.equal(rows[4].UNCLASSIFIED, 2);
  assert.equal(rows.reduce((sum, row) => sum + row.total, 0), 7);
  assert.deepEqual(contract.sumChannelCurrencies(rows), { NGN: '1050.00', USD: '10.00' });

  assert.equal(contract.buildChannelRows(rows, 7, false)[0].confirmedFraud, null);
});

test('channel panel shows fixed rows, unflagged, confirmed-fraud availability and reconciliation', () => {
  const cells = [];
  const data = fixture();
  data.channels = [{
    channel: 'Mobile Money', LOW: 2, MEDIUM: 0, HIGH: 1, CRITICAL: 1,
    UNCLASSIFIED: 1, flagged: 2, unflagged: 2, confirmedFraud: 0, total: 4,
    percentageOfTotal: 80, flaggedPercentage: 50,
    valueByCurrency: { NGN: '1000.00', USD: '20.00' },
  }, {
    channel: 'Crypto', LOW: 1, MEDIUM: 0, HIGH: 0, CRITICAL: 0,
    UNCLASSIFIED: 0, flagged: 0, unflagged: 1, confirmedFraud: 0, total: 1,
    percentageOfTotal: 20, flaggedPercentage: 0,
    valueByCurrency: { NGN: '50.00' },
  }];
  cells[5] = data;
  cells[7] = false;
  const html = renderToStaticMarkup(load(cells).render({}));

  assert.match(html, /Transaction Count by Channel/);
  assert.match(html, /Other \/ unknown/);
  assert.match(html, /Unflagged/);
  assert.match(html, /Confirmed fraud/);
  assert.match(html, /Not recorded/);
  assert.match(html, /authoritative total 5/);
  assert.match(html, /displayed channel total 5/);
  assert.match(html, /difference 0/);
  assert.match(html, /NGN 1,050\.00/);
  assert.doesNotMatch(html, /undefined|NaN/);
});

test('integer tick scale and time-based spacing fix count/date overlap', () => {
  const contract = loadContract();
  const scale = contract.niceIntegerScale(2, 4);
  assert.deepEqual(scale.ticks, [0, 1, 2, 3, 4]);
  assert.equal(scale.max, 4);

  const buckets = [
    { bucket: '2026-11-25T00:00:00.000Z', LOW: 2, MEDIUM: 0, HIGH: 0, CRITICAL: 0, UNCLASSIFIED: 0, total: 2 },
    { bucket: '2026-11-25T01:00:00.000Z', LOW: 0, MEDIUM: 0, HIGH: 1, CRITICAL: 0, UNCLASSIFIED: 0, total: 1 },
    { bucket: '2026-11-25T05:00:00.000Z', LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 1, UNCLASSIFIED: 0, total: 1 },
  ];
  const geometry = contract.buildTrendGeometry(buckets, contract.RISK_LEVELS, 720, 240, 'hour');
  const firstGap = geometry.xPositions[1] - geometry.xPositions[0];
  const secondGap = geometry.xPositions[2] - geometry.xPositions[1];
  assert.ok(secondGap > firstGap * 3.5, 'four-hour gap must occupy more width than one-hour gap');
  assert.equal(geometry.xPositions[0], geometry.pad.left);
  assert.ok(geometry.xPositions[2] <= 720 - geometry.pad.right);
  assert.ok(geometry.pad.bottom >= 40, 'date labels need their own baseline');
  assert.deepEqual(geometry.xTicks.map(tick => tick.anchor).slice(-1), ['end']);
  assert.ok(geometry.xTicks.every(tick => tick.title.includes('2026-11-25T')));
  assert.ok(geometry.markers.some(marker => marker.title === '2026-11-25T05:00:00.000Z · CRITICAL: 1 transactions'));
});

test('risk and channel dedicated views share the same analytics implementation', () => {
  const riskCells = [];
  riskCells[5] = fixture();
  riskCells[7] = false;
  const riskHtml = renderToStaticMarkup(load(riskCells).render({ view: 'risk' }));
  assert.match(riskHtml, /Transaction Risk Distribution Over Time/);
  assert.doesNotMatch(riskHtml, /Transaction Count by Channel/);
  assert.doesNotMatch(riskHtml, /Counts by merchant/);

  const channelCells = [];
  channelCells[5] = fixture();
  channelCells[7] = false;
  const channelHtml = renderToStaticMarkup(load(channelCells).render({ view: 'channels' }));
  assert.match(channelHtml, /Transaction Count by Channel/);
  assert.doesNotMatch(channelHtml, /Transaction Risk Distribution Over Time/);
  assert.match(channelHtml, /Contribution to total/);
  assert.doesNotMatch(channelHtml, /Share of total/);
  assert.match(channelHtml, /Scoped to assigned merchants|All merchants/);
});

test('analytics reset clears range, filters, toggles and auto refresh', () => {
  const harness = load([], async () => Response.json(fixture()));
  harness.cells[0] = 'Mobile Money';
  harness.cells[1] = 'day';
  harness.cells[2] = '2026-11-24T00:00';
  harness.cells[3] = '2026-11-25T00:00';
  harness.cells[9] = 'merchant-a';
  harness.cells[10] = 'NGN';
  harness.cells[11] = 'SYNTHETIC';
  harness.cells[12] = 'HIGH';
  harness.cells[13] = true;
  harness.cells[15] = '7d';
  harness.cells[5] = fixture();
  harness.cells[7] = false;
  const tree = harness.render({});
  const button = walk(tree, node => node.type === 'button' && node.props['aria-label'] === 'Reset analytics filters');
  assert.ok(button, 'reset button must be present');
  button.props.onClick();
  assert.equal(harness.cells[0], '');
  assert.equal(harness.cells[1], 'auto');
  assert.equal(harness.cells[2], '');
  assert.equal(harness.cells[3], '');
  assert.equal(harness.cells[9], '');
  assert.equal(harness.cells[10], '');
  assert.equal(harness.cells[11], '');
  assert.equal(harness.cells[12], '');
  assert.equal(harness.cells[13], false);
  assert.equal(harness.cells[15], '');
  assert.equal(harness.cells[8], 1);
});

test('all analytics filters are combined into one authorised backend query', async () => {
  const requests = [];
  const harness = load([], async url => {
    requests.push(String(url));
    return Response.json(fixture());
  }, { runEffects: true });
  harness.cells[0] = 'OTHER_UNKNOWN';
  harness.cells[1] = 'day';
  harness.cells[2] = '2026-11-24T00:00';
  harness.cells[3] = '2026-11-25T00:00';
  harness.cells[9] = 'merchant-a';
  harness.cells[10] = 'NGN';
  harness.cells[11] = 'SYNTHETIC';
  harness.cells[12] = 'HIGH';
  await harness.settle();
  const url = new URL(requests.find(request => request.includes('/api/transactions/analytics')), 'http://localhost');
  assert.equal(url.searchParams.get('channel'), 'OTHER_UNKNOWN');
  assert.equal(url.searchParams.get('interval'), 'day');
  assert.ok(url.searchParams.get('from'));
  assert.ok(url.searchParams.get('to'));
  assert.equal(url.searchParams.get('merchantId'), 'merchant-a');
  assert.equal(url.searchParams.get('currency'), 'NGN');
  assert.equal(url.searchParams.get('provenance'), 'SYNTHETIC');
  assert.equal(url.searchParams.get('riskLevel'), 'HIGH');
});

test('analytics loading, empty and error states are explicit', () => {
  const loadingCells = [];
  loadingCells[7] = true;
  assert.match(renderToStaticMarkup(load(loadingCells).render({})), /Loading analytics…/);

  const errorCells = [];
  errorCells[6] = 'Transaction analytics unavailable.';
  errorCells[7] = false;
  assert.match(renderToStaticMarkup(load(errorCells).render({})), /Transaction analytics unavailable\./);

  const empty = fixture();
  empty.kpis.totalTransactions = 0;
  empty.channels = [];
  empty.riskSeries.buckets = [];
  const emptyCells = [];
  emptyCells[5] = empty;
  emptyCells[7] = false;
  const html = renderToStaticMarkup(load(emptyCells).render({}));
  assert.match(html, /No transactions fall in the selected range\./);
  assert.match(html, /No recorded value/);
  assert.match(html, /authoritative total 0/);
});

test('chart axis titles use separate y positions instead of colliding with date labels', () => {
  const cells = [];
  cells[5] = fixture();
  cells[7] = false;
  const html = renderToStaticMarkup(load(cells).render({}));
  assert.match(html, /transform="rotate\(-90/);
  assert.match(html, />Count</);
  assert.match(html, />Date \/ time \(UTC\) · hour</);
  assert.doesNotMatch(html, />Time · hour</);
  assert.match(html, /count axis 0 to 4/);
});


test('SUPER_ADMIN organisation filter is available in both dedicated analytics views', () => {
  for (const view of ['channels', 'risk']) {
    const harness = load([]);
    harness.cells[14] = 'SUPER_ADMIN';
    harness.cells[17] = [
      { id: 'tenant-a', name: 'Organisation A' },
      { id: 'tenant-b', name: 'Organisation B' },
    ];

    const tree = harness.render({ view });
    const select = walk(tree, node =>
      node.type === 'select' &&
      node.props['aria-label'] === 'Analytics organisation'
    );

    assert.ok(select);
    const html = renderToStaticMarkup(tree);
    assert.match(html, /All organisations/);
    assert.match(html, /Organisation A/);
    assert.match(html, /Organisation B/);
  }
});

test('organisation selector is unavailable to tenant-scoped roles', () => {
  for (const role of ['ADMIN', 'ANALYST', 'MERCHANT_OWNER', 'VIEWER']) {
    const harness = load([]);
    harness.cells[14] = role;

    const tree = harness.render({});
    const select = walk(tree, node =>
      node.type === 'select' &&
      node.props['aria-label'] === 'Analytics organisation'
    );

    assert.ok(!select);
  }
});

test('changing organisation clears incompatible merchant and currency filters', () => {
  const harness = load([]);
  harness.cells[14] = 'SUPER_ADMIN';
  harness.cells[9] = 'merchant-a';
  harness.cells[10] = 'NGN';
  harness.cells[5] = fixture();

  const tree = harness.render({});
  const select = walk(tree, node =>
    node.type === 'select' &&
    node.props['aria-label'] === 'Analytics organisation'
  );

  assert.ok(select);
  select.props.onChange({ target: { value: 'tenant-b' } });

  assert.equal(harness.cells[16], 'tenant-b');
  assert.equal(harness.cells[9], '');
  assert.equal(harness.cells[10], '');
  assert.equal(harness.cells[5], undefined);
});

test('SUPER_ADMIN selected organisation is forwarded in analytics query', async () => {
  const requests = [];
  const harness = load([], async url => {
    requests.push(String(url));

    if (String(url).includes('/api/auth/me')) {
      return Response.json({ user: { role: 'SUPER_ADMIN' } });
    }

    if (String(url).includes('/api/tenants')) {
      return Response.json({
        tenants: [{ id: 'tenant-b', name: 'Organisation B' }],
      });
    }

    return Response.json(fixture());
  }, { runEffects: true });

  harness.cells[14] = 'SUPER_ADMIN';
  harness.cells[16] = 'tenant-b';

  await harness.settle();

  const request = requests.find(value =>
    value.includes('/api/transactions/analytics')
  );

  assert.ok(request);
  const url = new URL(request, 'http://localhost');
  assert.equal(url.searchParams.get('orgId'), 'tenant-b');
});

test('reset analytics filters clears selected organisation', () => {
  const harness = load([]);
  harness.cells[14] = 'SUPER_ADMIN';
  harness.cells[16] = 'tenant-b';

  const tree = harness.render({});
  const button = walk(tree, node =>
    node.type === 'button' &&
    node.props['aria-label'] === 'Reset analytics filters'
  );

  assert.ok(button);
  button.props.onClick();
  assert.equal(harness.cells[16], '');
});
