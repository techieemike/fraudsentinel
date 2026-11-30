import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url), ts = require('typescript'), React = require('react');
require.extensions['.ts'] = require.extensions['.tsx'] = (module,filename)=>module._compile(ts.transpileModule(readFileSync(filename,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,filename);
const { renderToStaticMarkup } = require('react-dom/server');
const input = readFileSync(new URL('./transaction-records.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(input, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
function walk(node, predicate) { if (!node || typeof node !== 'object') return; if (predicate(node)) return node; for (const child of React.Children.toArray(node.props?.children)) { const found = walk(child, predicate); if (found) return found; } }
function text(node) { return typeof node === 'string' ? node : React.Children.toArray(node?.props?.children).map(text).join(''); }
function harness(empty = false) {
  const cells = [], requests = [], effects = []; let cursor = 0, previous, cleanup, scrolled = 0;
  const rows = empty ? [] : Array.from({ length: 36 }, (_, i) => ({ id: String(i), transactionRef: 'REF-' + i, merchantId: 'merchant', merchant: { name: 'Assigned merchant' }, amount: 100, currency: 'USD', riskLevel: i < 30 ? 'LOW' : i < 33 ? 'MEDIUM' : i < 35 ? 'HIGH' : 'CRITICAL', decision: 'REVIEW', transactionTimestamp: '2026-01-01' }));
  const localRequire = name => name === 'react' ? { ...React,
    useState(initial) { const index = cursor++; if (!(index in cells)) cells[index] = initial; return [cells[index], value => { cells[index] = typeof value === 'function' ? value(cells[index]) : value; }]; },
    useEffect(fn, deps) { if (JSON.stringify(previous) !== JSON.stringify(deps)) { previous = deps; effects.push(fn); } },
  } : require(name);
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'fetch', 'document', 'requestAnimationFrame', compiled)(localRequire, module, module.exports,
    async url => {
      requests.push(url);
      if (url.endsWith('/stats')) return Response.json({ totalTransactions: rows.length, risk: Object.fromEntries(['LOW','MEDIUM','HIGH','CRITICAL'].map(risk => [risk.toLowerCase(), rows.filter(row => row.riskLevel === risk).length])) });
      const query = new URL(url, 'http://localhost').searchParams, page = Number(query.get('page'));
      const selected = rows.filter(row => !query.has('riskLevel') || row.riskLevel === query.get('riskLevel'));
      return Response.json({ data: selected.slice((page - 1) * 25, page * 25), pagination: { total: selected.length } });
    }, { getElementById: () => ({ scrollIntoView() { scrolled++; }, focus() {} }) }, fn => fn());
  function render() { cursor = 0; return module.exports.default({}); }
  async function settle() { for (const effect of effects.splice(0)) { cleanup?.(); cleanup = effect(); } await new Promise(setImmediate); await new Promise(setImmediate); return render(); }
  return { render, settle, requests, get scrolled() { return scrolled; } };
}
test('transaction cards filter real row requests, reset pagination and scroll to records', async () => {
  const h = harness(); h.render(); let tree = await h.settle();
  walk(tree, node => node.type === 'button' && String(node.key).endsWith('LOW')).props.onClick(); h.render(); tree = await h.settle();
  assert.match(h.requests.at(-2), /page=1.*riskLevel=LOW/); assert.ok(h.scrolled > 0);
  walk(tree, node => node.type === 'button' && text(node) === 'Next').props.onClick(); h.render(); tree = await h.settle();
  assert.match(h.requests.at(-2), /page=2.*riskLevel=LOW/);
  const html = renderToStaticMarkup(tree); assert.match(html, /REF-29/); assert.doesNotMatch(html, /REF-30/);
  walk(tree, node => node.type === 'button' && text(node) === 'Reset filters').props.onClick(); h.render(); await h.settle();
  assert.match(h.requests.at(-2), /page=1/); assert.doesNotMatch(h.requests.at(-2), /riskLevel/);
});
test('empty transaction selections show a useful empty state and disabled pagination', async () => {
  const h = harness(true); h.render(); const tree = await h.settle();
  assert.match(renderToStaticMarkup(tree), /No authorised transactions match/);
  assert.equal(walk(tree, node => node.type === 'button' && text(node) === 'Next').props.disabled, true);
});
test('administrator sidebars retain role-correct Audit Logs positions in the shared persistent shell', () => {
  const source = ts.createSourceFile('shell.tsx', readFileSync(new URL('./dashboard-shell.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let definition; function visit(node) { if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'dashboardNavigation') definition = node.initializer.getText(source); ts.forEachChild(node, visit); } visit(source);
  const navigation = new Function('return (' + definition + ')')();
  assert.equal(navigation.SUPER_ADMIN[3].label, 'Audit Logs'); assert.equal(navigation.ADMIN[4].label, 'Audit Logs');
  assert.equal(navigation.SUPER_ADMIN[3].href, '/dashboard/activity'); assert.equal(navigation.ADMIN[4].href, '/tenant/activity');
  for (const [folder, role] of Object.entries({ dashboard: 'SUPER_ADMIN', tenant: 'ADMIN', analyst: 'ANALYST', merchant: 'MERCHANT_OWNER', viewer: 'VIEWER' })) {
    const layout = readFileSync(new URL('./' + folder + '/layout.tsx', import.meta.url), 'utf8'); assert.ok(layout.includes('<DashboardShell role="' + role + '">'));
  }
});
test('organisation statistic handlers set filters, reset paging and focus the record destination', () => {
  const source = ts.createSourceFile('page.tsx', readFileSync(new URL('./dashboard/page.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler; function visit(node) { if (ts.isFunctionDeclaration(node) && node.name?.text === 'selectOrganisations') handler = node.getText(source); ts.forEachChild(node, visit); } visit(source);
  const code = ts.transpileModule(handler, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  for (const selected of ['ALL', 'ACTIVE', 'SUSPENDED']) {
    const state = {}; const context = { setOrganisationFilter: value => state.filter = value, setOrganisationPage: value => state.page = value, requestAnimationFrame: fn => fn(), document: { getElementById: id => { state.destination = id; return { scrollIntoView() {}, focus() {} }; } } };
    const run = new Function(...Object.keys(context), code + '; return selectOrganisations;')(...Object.values(context)); run(selected);
    assert.deepEqual(state, { filter: selected, page: 1, destination: 'organisations' });
  }
});
test('tenant user statistics navigate to actual status and role-filtered user records', () => {
  const source = ts.createSourceFile('page.tsx', readFileSync(new URL('./tenant/page.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const handlers = []; function visit(node) { if (ts.isJsxAttribute(node) && node.name.getText(source) === 'onClick' && node.getText(source).includes('/tenant/users?')) handlers.push(node.initializer.expression.getText(source)); ts.forEachChild(node, visit); } visit(source);
  const destinations = [];
  for (const handler of handlers) {
    const labels = handler.includes('[label]') ? ['Analysts','Merchant owners','Viewers'] : [''];
    for (const label of labels) {
      const code = ts.transpileModule('const run = ' + handler, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
      new Function('window', 'label', code + ';run();')({ location: { assign: value => destinations.push(value) } }, label);
    }
  }
  assert.deepEqual(destinations.sort(), ['/tenant/users?status=ALL','/tenant/users?status=ACTIVE','/tenant/users?status=INACTIVE','/tenant/users?role=ANALYST','/tenant/users?role=MERCHANT_OWNER','/tenant/users?role=VIEWER'].sort());
});
test('escalation statistics clear competing search filters, reset paging and focus the actual table', () => {
  const source = ts.createSourceFile('page.tsx', readFileSync(new URL('./tenant/escalation-management.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler; function visit(node) { if (ts.isFunctionDeclaration(node) && node.name?.text === 'selectStatus') handler = node.getText(source); ts.forEachChild(node, visit); } visit(source);
  const code = ts.transpileModule(handler, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  for (const selected of ['ALL','PENDING','APPROVED','REJECTED']) {
    const state = {}; const context = { setStatusFilter: value => state.filter = value, setSearch: value => state.search = value, setPage: value => state.page = value, setSelectedId: value => state.selectedId = value, setResolution: value => state.resolution = value, requestAnimationFrame: fn => fn(), document: { getElementById: id => { state.destination = id; return { scrollIntoView() {}, focus() {} }; } } };
    new Function(...Object.keys(context), code + ';return selectStatus;')(...Object.values(context))(selected);
    assert.deepEqual(state, { filter: selected, search: '', page: 1, selectedId: null, resolution: '', destination: 'escalation-records' });
  }
});
test('existing Analyst drilldowns retain filters, queue navigation and page reset', () => {
  const source = ts.createSourceFile('page.tsx', readFileSync(new URL('./analyst/page.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler; function visit(node) { if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'handleDashboardCardClick') handler = node.initializer.getText(source); ts.forEachChild(node, visit); } visit(source);
  const code = ts.transpileModule('const run = ' + handler, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const state = {}; const context = { window: { setTimeout: fn => fn() }, document: { getElementById: id => { state.destination = id; return { scrollIntoView() {} }; } } };
  for (const key of ['SelectedDashboardCard','EscalationPage','RiskFilter','DashboardView','StatusFilter','DateFrom','DateTo','Page','ActiveTab']) context['set' + key] = value => state[key] = value;
  new Function(...Object.keys(context), code + ';return run;')(...Object.values(context))('Pending escalations', null, 'PENDING_ESCALATIONS');
  assert.equal(state.Page, 1); assert.equal(state.EscalationPage, 1); assert.equal(state.DashboardView, 'PENDING_ESCALATIONS'); assert.equal(state.ActiveTab, 'queue'); assert.equal(state.destination, 'analyst-review-queue');
});
test('all five main dashboards mount transaction analytics and ML health directly', () => {
  const expectations = {
    'dashboard/page.tsx': ['<TransactionAnalytics />', '<ModelHealth />'],
    'tenant/page.tsx': ['<TransactionAnalytics />', '<ModelHealth detailHref="/tenant/model-health" />'],
    'analyst/page.tsx': ['<TransactionAnalytics />', '<ModelHealth detailHref="/analyst/model-health" readOnly />'],
    'merchant/page.tsx': ['<TransactionAnalytics merchantFilterLocked />', '<ModelHealth />'],
    'viewer/page.tsx': ['<TransactionAnalytics />', '<ModelHealth />'],
  };
  for (const [file, expected] of Object.entries(expectations)) {
    const source = readFileSync(new URL('./' + file, import.meta.url), 'utf8');
    assert.ok(source.includes('import TransactionAnalytics from "../transaction-analytics"'), file);
    assert.ok(source.includes('import ModelHealth from "../model-health"'), file);
    for (const fragment of expected) assert.ok(source.includes(fragment), `${file}: ${fragment}`);
  }
});
test('detail routes reuse ML health with analyst read-only projection', () => {
  const tenant = readFileSync(new URL('./tenant/model-health/page.tsx', import.meta.url), 'utf8');
  const analyst = readFileSync(new URL('./analyst/model-health/page.tsx', import.meta.url), 'utf8');
  assert.match(tenant, /<ModelHealth \/>/);
  assert.match(analyst, /<ModelHealth readOnly \/>/);
});

const FOUR_NEW_ITEMS = {
  SUPER_ADMIN: [
    { label: 'Transaction Simulator', href: '/dashboard/transaction-simulator' },
    { label: 'ML Health', href: '/dashboard/ml-health' },
    { label: 'Transaction Channel Count', href: '/dashboard/transaction-channel-count' },
    { label: 'Live Risk Distribution', href: '/dashboard/live-risk-distribution' },
  ],
  ADMIN: [
    { label: 'Transaction Simulator', href: '/tenant/transaction-simulator' },
    { label: 'ML Health', href: '/tenant/ml-health' },
    { label: 'Transaction Channel Count', href: '/tenant/transaction-channel-count' },
    { label: 'Live Risk Distribution', href: '/tenant/live-risk-distribution' },
  ],
  ANALYST: [
    { label: 'ML Health', href: '/analyst/ml-health' },
    { label: 'Transaction Channel Count', href: '/analyst/transaction-channel-count' },
    { label: 'Live Risk Distribution', href: '/analyst/live-risk-distribution' },
  ],
  MERCHANT_OWNER: [
    { label: 'ML Health', href: '/merchant/ml-health' },
    { label: 'Transaction Channel Count', href: '/merchant/transaction-channel-count' },
    { label: 'Live Risk Distribution', href: '/merchant/live-risk-distribution' },
  ],
  VIEWER: [
    { label: 'ML Health', href: '/viewer/ml-health' },
    { label: 'Transaction Channel Count', href: '/viewer/transaction-channel-count' },
    { label: 'Live Risk Distribution', href: '/viewer/live-risk-distribution' },
  ],
};
const ORIGINAL_NAV_LABELS = {
  SUPER_ADMIN: ['Overview', 'Organisations', 'Platform settings', 'Audit Logs', 'Onboarding', 'Streaming operations', 'Detection Rules', 'Reports'],
  ADMIN: ['Overview', 'User management', 'Investigations', 'Escalations', 'Audit Logs', 'Onboarding', 'Merchants', 'Transactions', 'Live Transactions', 'Detection Rules', 'Reports'],
  ANALYST: ['Overview', 'Investigation queue', 'Detection Rules', 'Reports'],
  MERCHANT_OWNER: ['Overview', 'Transactions', 'Reports'],
  VIEWER: ['Overview', 'Transactions', 'Detection Rules', 'Reports'],
};
function navigationSource() {
  const source = ts.createSourceFile('shell.tsx', readFileSync(new URL('./dashboard-shell.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let definition;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'dashboardNavigation') definition = node.initializer.getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return new Function('return (' + definition + ')')();
}
const ROLE_FOLDERS = { SUPER_ADMIN: 'dashboard', ADMIN: 'tenant', ANALYST: 'analyst', MERCHANT_OWNER: 'merchant', VIEWER: 'viewer' };

const SHELL_LINK = props => React.createElement('a', props);
const SHELL_ICON = props => React.createElement('span', props);
const shellSourceText = readFileSync(new URL('./dashboard-shell.tsx', import.meta.url), 'utf8');
const shellCompiled = ts.transpileModule(shellSourceText, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React } }).outputText;
function shellHarness(role, initialPathname, initialHash = '') {
  const state = [], effectSlots = [], pendingEffects = [], listeners = {}, pushed = [], scrolled = [], focused = [];
  let pathname = initialPathname, renderCursor = 0, effectCursor = 0;
  const location = { hash: initialHash };
  const windowStub = {
    location,
    history: { pushState(_state, _title, url) { pushed.push(url); location.hash = url.includes('#') ? '#' + url.split('#')[1] : ''; } },
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    addEventListener(type, fn) { (listeners[type] ||= new Set()).add(fn); },
    removeEventListener(type, fn) { listeners[type]?.delete(fn); },
    scrollTo() {},
  };
  const documentStub = {
    body: { style: {} },
    addEventListener() {}, removeEventListener() {},
    getElementById(id) { return { id, tabIndex: 0, scrollIntoView() { scrolled.push(id); }, focus() { focused.push(id); } }; },
  };
  const reactStub = {
    ...React, default: React,
    useState(initial) { const index = renderCursor++; if (!(index in state)) state[index] = initial; return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
    useRef(initial) { const index = renderCursor++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
    useEffect(fn, deps) {
      const index = effectCursor++, slot = effectSlots[index];
      if (!slot || JSON.stringify(slot.deps) !== JSON.stringify(deps)) pendingEffects.push({ index, fn, previous: slot?.cleanup });
      effectSlots[index] = { deps, fn, cleanup: slot?.cleanup };
    },
  };
  const module = { exports: {} };
  const localRequire = name => {
    if (name === 'react') return reactStub;
    if (name === 'next/link') return { default: SHELL_LINK };
    if (name === 'next/navigation') return { usePathname: () => pathname };
    if (name === 'lucide-react') return { Activity: SHELL_ICON, Menu: SHELL_ICON, X: SHELL_ICON };
    if (name === './notification-centre') return { default: () => null };
    return require(name);
  };
  new Function('require', 'module', 'exports', 'React', 'window', 'document', shellCompiled)(localRequire, module, module.exports, reactStub, windowStub, documentStub);
  function render(nextPathname = pathname) {
    pathname = nextPathname; renderCursor = 0; effectCursor = 0;
    return module.exports.default({ role, children: React.createElement('main', null, 'content') });
  }
  function flush() {
    for (const { index, fn, previous } of pendingEffects.splice(0)) {
      previous?.(); effectSlots[index].cleanup = fn();
    }
  }
  function links(tree) {
    const found = [];
    function visit(node) {
      if (!node || typeof node !== 'object') return;
      if (node.type === SHELL_LINK) found.push(node.props);
      for (const child of React.Children.toArray(node.props?.children)) visit(child);
    }
    visit(tree); return found;
  }
  function active(tree) {
    const matches = links(tree).filter(props => props['aria-current'] === 'page');
    assert.equal(matches.length, 1, `${role} ${pathname}${location.hash}: ${matches.length} active links`);
    return matches[0];
  }
  return {
    render, flush, links, active, pushed, scrolled, focused,
    get pathname() { return pathname; },
    setUrl(url) { const [path, anchor] = url.split('#'); pathname = path; location.hash = anchor ? '#' + anchor : ''; },
    fire(type) { for (const fn of [...(listeners[type] ?? [])]) fn(); },
  };
}
function mounted(h) { let tree = h.render(); h.flush(); return h.render(); }
function historyNavigate(h, url, type) { h.setUrl(url); h.fire(type); const tree = h.render(); h.flush(); return h.render(); }
function click(h, tree, label) {
  const props = h.links(tree).find(link => React.Children.toArray(link.children).map(text).join('') === label);
  assert.ok(props, `missing ${label} link`);
  const event = { defaultPrevented: false, button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, preventDefault() { this.defaultPrevented = true; } };
  props.onClick(event);
  return event;
}

test('URL and hash are authoritative for active navigation for every role and route', () => {
  assert.ok(shellSourceText.includes("addEventListener('hashchange'"));
  assert.ok(shellSourceText.includes("addEventListener('popstate'"));
  assert.doesNotMatch(shellSourceText, /addEventListener\(\s*['"]scroll['"]/);
  const navigation = navigationSource();
  for (const [role, items] of Object.entries(navigation)) {
    for (const item of items) {
      const [path, anchor] = item.href.split('#');
      const h = shellHarness(role, path, anchor ? '#' + anchor : '');
      const tree = mounted(h), selected = h.active(tree);
      assert.equal(selected.href, item.href, `${role}: ${item.href}`);
      assert.equal(selected['aria-current'], 'page', `${role}: ${item.href}`);
      assert.match(selected.className, /bg-blue-500\/15 text-blue-300/, `${role}: ${item.href}`);
      assert.ok(h.links(tree).filter(props => props !== selected).every(props => props['aria-current'] === undefined && props.className.includes('text-slate-300 hover:bg-white/5')), `${role}: ${item.href}`);
    }
  }
});

test('ADMIN escalations anchor stays selected instead of transactions on refresh, clicks and history', () => {
  for (const url of ['/tenant#escalations', '/tenant#transaction-records']) {
    const [path, anchor] = url.split('#');
    const h = shellHarness('ADMIN', path, '#' + anchor);
    assert.equal(h.active(mounted(h)).href, url, `fresh mount ${url}`);
  }
  const h = shellHarness('ADMIN', '/tenant');
  let tree = mounted(h);
  const event = click(h, tree, 'Escalations');
  assert.equal(event.defaultPrevented, true);
  tree = h.render();
  assert.equal(h.active(tree).href, '/tenant#escalations');
  assert.deepEqual(h.pushed, ['/tenant#escalations']);
  assert.deepEqual(h.scrolled, ['escalations']);
  assert.deepEqual(h.focused, ['escalations']);
  click(h, tree, 'Transactions');
  tree = h.render();
  assert.equal(h.active(tree).href, '/tenant#transaction-records');
  assert.equal(h.active(tree).href === '/tenant#escalations', false);
  assert.deepEqual(h.pushed, ['/tenant#escalations', '/tenant#transaction-records']);
  historyNavigate(h, '/tenant#escalations', 'popstate');
  assert.equal(h.active(h.render()).href, '/tenant#escalations');
});

test('direct URLs, fresh mounts and back/forward navigation keep all five roles correct', () => {
  const navigation = navigationSource();
  for (const [role, items] of Object.entries(navigation)) {
    const anchor = items.find(item => item.href.includes('#'));
    const dedicated = items.find(item => item.href !== items[0].href && !item.href.includes('#'));
    const urls = [items[0].href, anchor.href, dedicated.href, items.at(-1).href];
    for (const url of urls) {
      const [path, hash] = url.split('#');
      const fresh = shellHarness(role, path, hash ? '#' + hash : '');
      assert.equal(fresh.active(mounted(fresh)).href, url, `${role}: fresh ${url}`);
    }
    const h = shellHarness(role, urls[0].split('#')[0]);
    mounted(h);
    assert.equal(h.active(h.render()).href, urls[0]);
    assert.equal(h.active(historyNavigate(h, anchor.href, 'hashchange')).href, anchor.href, `${role}: hashchange`);
    assert.equal(h.active(historyNavigate(h, anchor.href, 'popstate')).href, anchor.href, `${role}: popstate hash`);
    assert.equal(h.active(historyNavigate(h, dedicated.href, 'popstate')).href, dedicated.href, `${role}: popstate route`);
    assert.equal(h.active(historyNavigate(h, anchor.href, 'popstate')).href, anchor.href, `${role}: back`);
    assert.equal(h.active(historyNavigate(h, dedicated.href, 'popstate')).href, dedicated.href, `${role}: forward`);
  }
});

test('four navigation items are appended with exact role matrix and no duplicates', () => {
  const navigation = navigationSource();
  for (const [role, original] of Object.entries(ORIGINAL_NAV_LABELS)) {
    const items = navigation[role];
    assert.deepEqual(items.slice(0, original.length).map(item => item.label), original, role);
    assert.deepEqual(items.slice(original.length), FOUR_NEW_ITEMS[role], role);
    assert.equal(new Set(items.map(item => item.href)).size, items.length, `${role}: duplicate route`);
    assert.equal(new Set(items.map(item => item.label)).size, items.length, `${role}: duplicate label`);
    assert.ok(items.slice(original.length).every(item => !item.href.includes('#')), `${role}: dedicated item contains a hash`);
  }
  const shell = readFileSync(new URL('./dashboard-shell.tsx', import.meta.url), 'utf8');
  assert.ok(shell.includes('pathname === path'), 'active state must still compare the current path');
  assert.ok(shell.includes('w-64'), 'sidebar width must remain unchanged');
});

test('each appended route file exists and simulator routes are administrator-only', () => {
  const navigation = navigationSource();
  for (const [role, items] of Object.entries(FOUR_NEW_ITEMS)) {
    const folder = ROLE_FOLDERS[role];
    for (const item of items) {
      const segment = item.href.split('/').at(-1);
      assert.ok(existsSync(new URL(`./${folder}/${segment}/page.tsx`, import.meta.url)), `${role}: ${item.href}`);
    }
  }
  for (const route of ['dashboard/transaction-simulator', 'tenant/transaction-simulator']) {
    assert.ok(existsSync(new URL('./' + route + '/page.tsx', import.meta.url)), route);
  }
  const restricted = ['analyst', 'merchant', 'viewer'];
  for (const folder of restricted) {
    assert.equal(existsSync(new URL(`./${folder}/transaction-simulator/page.tsx`, import.meta.url)), false, folder);
  }
  for (const folder of restricted) {
    const nav = navigation[Object.keys(ROLE_FOLDERS).find(role => ROLE_FOLDERS[role] === folder)].map(item => item.href);
    assert.ok(nav.some(href => href.includes('/ml-health')));
    assert.ok(nav.some(href => href.includes('/transaction-channel-count')));
    assert.ok(nav.some(href => href.includes('/live-risk-distribution')));
    assert.equal(nav.some(href => href.includes('simulator')), false, folder);
  }
});

test('dedicated pages reuse the shared components with role-correct props', () => {
  const expectations = {
    'dashboard/transaction-simulator/page.tsx': ['<TransactionSimulatorPage platform />'],
    'tenant/transaction-simulator/page.tsx': ['<TransactionSimulatorPage />'],
    'dashboard/ml-health/page.tsx': ['<MlHealthPage />'],
    'tenant/ml-health/page.tsx': ['<MlHealthPage />'],
    'analyst/ml-health/page.tsx': ['<MlHealthPage readOnly />'],
    'merchant/ml-health/page.tsx': ['<MlHealthPage readOnly />'],
    'viewer/ml-health/page.tsx': ['<MlHealthPage readOnly />'],
    'dashboard/transaction-channel-count/page.tsx': ['<TransactionChannelCountPage />'],
    'tenant/transaction-channel-count/page.tsx': ['<TransactionChannelCountPage />'],
    'analyst/transaction-channel-count/page.tsx': ['<TransactionChannelCountPage />'],
    'merchant/transaction-channel-count/page.tsx': ['<TransactionChannelCountPage merchantFilterLocked />'],
    'viewer/transaction-channel-count/page.tsx': ['<TransactionChannelCountPage merchantFilterLocked />'],
    'dashboard/live-risk-distribution/page.tsx': ['<LiveRiskDistributionPage />'],
    'tenant/live-risk-distribution/page.tsx': ['<LiveRiskDistributionPage />'],
    'analyst/live-risk-distribution/page.tsx': ['<LiveRiskDistributionPage />'],
    'merchant/live-risk-distribution/page.tsx': ['<LiveRiskDistributionPage merchantFilterLocked />'],
    'viewer/live-risk-distribution/page.tsx': ['<LiveRiskDistributionPage merchantFilterLocked />'],
  };
  for (const [file, fragments] of Object.entries(expectations)) {
    const source = readFileSync(new URL('./' + file, import.meta.url), 'utf8');
    assert.ok(source.includes("from '../../dedicated-feature-pages'"), file);
    for (const fragment of fragments) assert.ok(source.includes(fragment), `${file}: ${fragment}`);
  }
  const shared = readFileSync(new URL('./dedicated-feature-pages.tsx', import.meta.url), 'utf8');
  for (const fragment of [
    '<LiveTransactions platform={platform} view="simulator" />',
    '<ModelHealth readOnly={readOnly} />',
    '<TransactionAnalytics merchantFilterLocked={merchantFilterLocked} view="channels" />',
    '<TransactionAnalytics merchantFilterLocked={merchantFilterLocked} view="risk" />',
  ]) assert.ok(shared.includes(fragment), fragment);
});



test('Investigations navigation is exclusive to tenant administrators', () => {
  const navigation = navigationSource();

  for (const [role, items] of Object.entries(navigation)) {
    const matches = items.filter(
      item =>
        item.label === 'Investigations' ||
        item.href === '/tenant/investigations'
    );

    assert.equal(
      matches.length,
      role === 'ADMIN' ? 1 : 0,
      `${role}: Investigations navigation access`
    );
  }

  const items = navigation.ADMIN;
  const index = items.findIndex(
    item => item.label === 'Investigations'
  );

  assert.equal(index, 2);
  assert.equal(items[index].href, '/tenant/investigations');
  assert.equal(items[index + 1].label, 'Escalations');
  assert.equal(items[index + 2].label, 'Audit Logs');
});

test('Investigations dedicated route exists and is selected on direct navigation', () => {
  assert.ok(
    existsSync(
      new URL('./tenant/investigations/page.tsx', import.meta.url)
    )
  );

  const harness = shellHarness(
    'ADMIN',
    '/tenant/investigations'
  );

  const active = harness.active(mounted(harness));

  assert.equal(active.href, '/tenant/investigations');
});
