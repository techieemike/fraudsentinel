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
  new Function('module', 'exports', transpile('./model-telemetry-contract.ts'))(
    helper,
    helper.exports,
  );
  return helper.exports;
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

function load(cells = [], options = {}) {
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
    if (/^\.\/model-telemetry-contract$/.test(name)) return loadContract();
    return require(name);
  };
  new Function('require', 'module', 'exports', 'fetch', transpile('./model-health.tsx'))(
    dependency,
    module,
    module.exports,
    options.fetch ?? globalThis.fetch,
  );
  return {
    cells,
    render(props = {}) { cursor = 0; return module.exports.default(props); },
    async settle() {
      this.render();
      for (const effect of effects.splice(0)) await effect();
      await new Promise(setImmediate);
      return this.render();
    },
  };
}

function fixture() {
  return {
    generatedAt: '2026-11-25T01:00:00.000Z',
    scope: { platformAggregate: false, orgId: 'tenant-a' },
    window: { from: '2026-11-25T00:00:00.000Z', to: '2026-11-25T01:00:00.000Z', interval: 'hour', source: 'REQUESTED' },
    health: {
      available: false, status: null, version: null, weights: null, fallbackWeights: null,
      observedAt: '2026-11-25T01:00:00.000Z',
    },
    latency: {
      samples: { processing: 4, inference: 3, explanation: 2 },
      processingMs: { p50: 120, p95: 180, p99: 195 },
      inferenceMs: { p50: 40, p95: 55, p99: 60 },
      explanationMs: { p50: 10, p95: 12, p99: 14 },
    },
    modelLatency: [{ model: 'lightgbm', samples: 2, p50: 5, p95: 7, p99: 8 }],
    throughput: {
      interval: 'hour',
      buckets: [
        { bucket: '2026-11-25T00:00:00.000Z', accepted: 3, published: 3, scored: 2, failed: 1 },
        { bucket: '2026-11-25T01:00:00.000Z', accepted: 0, published: 0, scored: 0, failed: 0 },
      ],
      totals: { accepted: 3, published: 3, scored: 2, failed: 1 },
      emptyIntervals: 1,
    },
    processing: {
      statuses: [{ status: 'SCORED', count: 2 }],
      errors: [{ code: 'SCORING_FAILED', count: 1 }],
    },
    backlog: { pending: 2, oldestPendingAt: '2026-11-25T00:00:00.000Z', oldestAgeSeconds: 42 },
    staleness: { lastScoredAt: '2026-11-25T01:00:00.000Z', ageSeconds: 20 },
    governance: {
      modelVersions: [{ version: 'synthetic-trees-graphsage-v3.1', count: 2 }],
      fallbackReasons: [{ reason: 'NO_PRIOR_RELATIONSHIPS', count: 1 }],
      explanationStatuses: [{ status: 'AVAILABLE', count: 2 }],
    },
    metrics: {
      averageInferenceMs: 12.34,
      inferenceErrorRate: 5.5,
      fallbackRate: 2.25,
      processingRetries: 3,
      featureDriftPsi: null,
      missingFeatureValues: null,
    },
  };
}

test('telemetry geometry plots recorded percentiles and one point per throughput bucket', () => {
  const contract = loadContract();
  const data = fixture();
  const percentile = contract.buildPercentileGeometry(data.latency, 720, 240);
  assert.equal(percentile.bars.length, 9);
  assert.equal(percentile.peak, 195);
  assert.ok(percentile.bars.every((bar) => bar.value !== null));
  assert.ok(percentile.yTicks.includes(0));

  const throughput = contract.buildThroughputGeometry(
    data.throughput.buckets,
    contract.THROUGHPUT_SERIES,
    'hour',
  );
  assert.equal(throughput.lines.length, 4);
  for (const line of throughput.lines) {
    assert.equal(line.points.split(' ').length, data.throughput.buckets.length);
  }
  assert.equal(throughput.peak, 3);
});

test('null percentiles do not create fabricated bars', () => {
  const contract = loadContract();
  const geometry = contract.buildPercentileGeometry({
    processingMs: { p50: null, p95: null, p99: null },
    inferenceMs: { p50: null, p95: null, p99: null },
    explanationMs: { p50: null, p95: null, p99: null },
  });
  assert.ok(geometry.bars.every((bar) => bar.value === null && bar.height === 0));
  assert.equal(geometry.peak, 1);
});

test('ML health panel shows measured telemetry without case content or XAI evidence', () => {
  const cells = [];
  cells[4] = fixture();
  cells[6] = false;
  const html = renderToStaticMarkup(load(cells).render());
  assert.match(html, /ML health and governance/);
  assert.match(html, /Scorer health unavailable/);
  assert.match(html, /synthetic-trees-graphsage-v3\.1/);
  assert.match(html, /NO_PRIOR_RELATIONSHIPS/);
  assert.match(html, /lightgbm p95/);
  assert.match(html, /<rect/);
  assert.match(html, /<polyline/);
  assert.match(html, /empty intervals shown as zero/);
  assert.doesNotMatch(html, /undefined|NaN/);
  assert.doesNotMatch(html, /rawPayload|aiExplanation|case ID|transaction ID/i);
  assert.match(html, /No transaction content, case detail, or explanations are shown/);
});

test('ML health panel labels platform aggregates without tenant detail', () => {
  const cells = [];
  const data = fixture();
  data.scope = { platformAggregate: true, orgId: null };
  cells[4] = data;
  cells[6] = false;
  const html = renderToStaticMarkup(load(cells).render());
  assert.match(html, /Platform aggregate only/);
  assert.doesNotMatch(html, /Tenant:/);
});

test('ML health shows measured operational metrics and explicit unavailable values', () => {
  const cells = [];
  cells[4] = fixture();
  cells[6] = false;
  const html = renderToStaticMarkup(load(cells).render());
  assert.match(html, /Average inference/);
  assert.match(html, /12\.34 ms/);
  assert.match(html, /5\.50%/);
  assert.match(html, /Processing retries/);
  assert.match(html, /Feature drift \(PSI\)/);
  assert.match(html, /Not recorded/);
  assert.doesNotMatch(html, /undefined|NaN/);
});

test('ML health exposes a read-only detail link for analysts', () => {
  const cells = [];
  cells[4] = fixture();
  cells[6] = false;
  const html = renderToStaticMarkup(
    load(cells).render({ detailHref: '/analyst/model-health', readOnly: true }),
  );
  assert.match(html, /href="\/analyst\/model-health"/);
  assert.match(html, /Open read-only detail/);
  assert.match(html, /Read-only monitoring/);
});

test('ML health flags stale telemetry', () => {
  const cells = [];
  const data = fixture();
  data.generatedAt = new Date(Date.now() - 10 * 60 * 60 * 1000).toISOString();
  cells[4] = data;
  cells[6] = false;
  const html = renderToStaticMarkup(load(cells).render());
  assert.match(html, /Stale — refresh required/);
});

test('simplified ML service view exposes status only, with no technical telemetry', () => {
  const cells = [];
  cells[4] = {
    generatedAt: '2026-11-25T01:00:00.000Z',
    scope: { platformAggregate: false, orgId: 'tenant-a' },
    service: {
      fraudDetection: 'DEGRADED',
      transactionMonitoring: 'HEALTHY',
      available: true,
      lastUpdatedAt: '2026-11-25T01:00:00.000Z',
      observedAt: '2026-11-25T01:00:00.000Z',
      alerts: [{ code: 'FRAUD_DETECTION_DEGRADED', message: 'Fraud detection service is degraded.' }],
    },
  };
  cells[6] = false;
  const html = renderToStaticMarkup(load(cells).render());
  assert.match(html, /ML service status/);
  assert.match(html, /DEGRADED/);
  assert.match(html, /Fraud detection service is degraded/);
  assert.match(html, /Detailed model telemetry, case content/);
  assert.doesNotMatch(html, /Measured latency percentiles|Processing throughput|synthetic-trees|NO_PRIOR_RELATIONSHIPS|p95|weights|latency ms/);
  assert.doesNotMatch(html, /undefined|NaN/);
});

test('telemetry presets cover last hour through 90 days with explicit intervals', () => {
  const contract = loadContract();
  const now = new Date('2026-11-25T12:00:00.000Z');
  const expectations = [
    ['hour', 1, 'hour'],
    ['24h', 24, 'hour'],
    ['7d', 24 * 7, 'day'],
    ['30d', 24 * 30, 'day'],
    ['90d', 24 * 90, 'day'],
  ];
  for (const [preset, hours, interval] of expectations) {
    const result = contract.telemetryRangePreset(preset, now);
    assert.equal(result.interval, interval, preset);
    assert.equal(result.from, contract.localInputValue(new Date(now.getTime() - hours * 3_600_000)), preset);
    assert.equal(result.to, contract.localInputValue(now), preset);
  }
});

test('telemetry tick scale is integral and measured TPS uses the actual window', () => {
  const contract = loadContract();
  assert.deepEqual(contract.niceIntegerScale(195, 4).ticks, [0, 50, 100, 150, 200]);
  assert.deepEqual(contract.niceIntegerScale(3, 4).ticks, [0, 1, 2, 3, 4]);
  assert.deepEqual(
    contract.measuredTps(
      { from: '2026-11-25T00:00:00.000Z', to: '2026-11-25T00:01:00.000Z' },
      30,
    ),
    { tps: 0.5, seconds: 60 },
  );
  assert.deepEqual(contract.measuredTps(undefined, 30), { tps: null, seconds: null });
});

test('telemetry geometry uses actual timestamps, integer ticks and distinct styling', () => {
  const contract = loadContract();
  const data = fixture();
  const percentile = contract.buildPercentileGeometry(data.latency, 720, 240);
  assert.equal(percentile.axisMax, 200);
  assert.ok(percentile.yTicks.every(tick => Number.isInteger(tick)));
  assert.ok(percentile.bars.some(bar => bar.title === 'Processing P99: 195.00 ms'));
  assert.ok(percentile.bars.some(bar => bar.title === 'Explanation P50: 10.00 ms'));

  const buckets = [
    { bucket: '2026-11-25T00:00:00.000Z', accepted: 3, published: 2, scored: 2, failed: 1 },
    { bucket: '2026-11-25T01:00:00.000Z', accepted: 1, published: 1, scored: 1, failed: 0 },
    { bucket: '2026-11-25T05:00:00.000Z', accepted: 2, published: 2, scored: 1, failed: 1 },
  ];
  const throughput = contract.buildThroughputGeometry(buckets, contract.THROUGHPUT_SERIES, 'hour');
  const firstGap = throughput.xPositions[1] - throughput.xPositions[0];
  const secondGap = throughput.xPositions[2] - throughput.xPositions[1];
  assert.ok(secondGap > firstGap * 3.5);
  assert.equal(throughput.axisMax, 4);
  assert.ok(throughput.yTicks.every(tick => Number.isInteger(tick)));
  assert.deepEqual([...new Set(throughput.lines.map(line => line.dash))].sort(), ['', '1 5', '2 4', '7 4']);
  assert.deepEqual([...new Set(throughput.lines.map(line => line.marker))].sort(), ['circle', 'diamond', 'square', 'triangle']);
  assert.ok(throughput.markers.some(marker => marker.title === '2026-11-25T00:00:00.000Z · accepted: 3 transactions'));
  assert.ok(throughput.xTicks.every(tick => tick.title.includes('2026-11-25T')));
});

test('ML health renders presets, UTC axes, exact hover titles and measured throughput', () => {
  const cells = [];
  cells[4] = fixture();
  cells[6] = false;
  const html = renderToStaticMarkup(load(cells).render());
  for (const label of [
    'Telemetry range preset', 'Last hour', 'Last 24 hours', 'Last 7 days', 'Last 30 days',
    'Last 90 days', 'Reset telemetry filters', 'Telemetry auto refresh',
  ]) assert.ok(html.includes(label), `missing ${label}`);
  assert.match(html, /Range inputs use your browser timezone/);
  assert.match(html, /Date \/ time \(UTC\) · hour/);
  assert.match(html, /Transactions per interval/);
  assert.match(html, /Measured accepted throughput 0 TPS over 3600s/);
  assert.match(html, /actual peak 195 ms; axis 0 to 200 ms/);
  assert.match(html, /Processing P50 120\.0 ms/);
  assert.match(html, /Inference P50 40\.0 ms/);
  assert.match(html, /Explanation P50 10\.0 ms/);
  assert.match(html, /stroke-dasharray="7 4"/);
  assert.match(html, /stroke-dasharray="2 4"/);
  assert.match(html, /stroke-dasharray="1 5"/);
  assert.match(html, /<title>2026-11-25T00:00:00\.000Z · accepted: 3 transactions<\/title>/);
  assert.match(html, /<rect[^>]*width="5"/);
  assert.doesNotMatch(html, /undefined|NaN/);
});

test('ML health reset and range preset update all filter state', async () => {
  const harness = load([], { runEffects: true, fetch: async () => Response.json(fixture()) });
  await harness.settle();
  const tree = harness.render();
  const preset = walk(tree, node => node.type === 'select' && node.props['aria-label'] === 'Telemetry range preset');
  assert.ok(preset, 'range preset must be present');
  preset.props.onChange({ target: { value: '7d' } });
  assert.equal(harness.cells[9], '7d');
  assert.equal(harness.cells[0], 'day');
  assert.ok(harness.cells[1]);
  assert.ok(harness.cells[2]);

  harness.cells[3] = ['accepted'];
  harness.cells[8] = true;
  const reset = walk(harness.render(), node => node.type === 'button' && node.props['aria-label'] === 'Reset telemetry filters');
  assert.ok(reset, 'reset button must be present');
  reset.props.onClick();
  assert.equal(harness.cells[0], 'auto');
  assert.equal(harness.cells[1], '');
  assert.equal(harness.cells[2], '');
  assert.equal(harness.cells[9], '');
  assert.equal(harness.cells[8], false);
  assert.deepEqual(harness.cells[3], [...loadContract().THROUGHPUT_SERIES]);
});

test('ML health shows disconnected, error and unavailable service states', () => {
  const disconnected = [];
  disconnected[5] = '';
  disconnected[6] = false;
  assert.match(renderToStaticMarkup(load(disconnected).render()), /Disconnected — no telemetry has been received yet\./);

  const errored = [];
  errored[5] = 'Model telemetry unavailable.';
  errored[6] = false;
  assert.match(renderToStaticMarkup(load(errored).render()), /Disconnected — Model telemetry unavailable\./);

  const serviceCells = [];
  serviceCells[4] = {
    generatedAt: '2026-11-25T01:00:00.000Z',
    scope: { platformAggregate: false, orgId: 'tenant-a' },
    service: {
      fraudDetection: 'UNAVAILABLE',
      transactionMonitoring: 'UNAVAILABLE',
      available: false,
      lastUpdatedAt: '2026-11-25T01:00:00.000Z',
      observedAt: '2026-11-25T01:00:00.000Z',
      alerts: [{ code: 'SERVICE_UNAVAILABLE', message: 'Fraud detection service is unavailable.' }],
    },
  };
  serviceCells[6] = false;
  const html = renderToStaticMarkup(load(serviceCells).render());
  assert.match(html, /UNAVAILABLE/);
  assert.match(html, /Fraud detection service is unavailable\./);
});
