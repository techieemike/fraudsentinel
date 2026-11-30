import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(
  new URL('./horizontal-table-navigation.ts', import.meta.url),
  'utf8',
);

class MockElement {
  constructor(selector = '') {
    this.selector = selector;
  }

  closest(selectors) {
    return selectors.split(',').includes(this.selector)
      ? this
      : null;
  }
}

class MockHTMLElement extends MockElement {
  constructor(selector = '', editable = false) {
    super(selector);
    this.isContentEditable = editable;
  }
}

const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const exported = {};

vm.runInNewContext(compiled, {
  exports: exported,
  Element: MockElement,
  HTMLElement: MockHTMLElement,
});

const {
  handleHorizontalTableKeyDown,
  focusHorizontalTable,
} = exported;

function fixture(overrides = {}) {
  const calls = {
    prevented: 0,
    stopped: 0,
    focused: 0,
    focusOptions: null,
  };

  const container = {
    scrollLeft: 300,
    scrollWidth: 1200,
    clientWidth: 600,

    focus(options) {
      calls.focused++;
      calls.focusOptions = options;
    },
  };

  const event = {
    key: 'ArrowRight',
    repeat: false,
    button: 0,
    defaultPrevented: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    nativeEvent: { isComposing: false },
    target: new MockHTMLElement(),
    currentTarget: container,

    preventDefault() {
      calls.prevented++;
    },

    stopPropagation() {
      calls.stopped++;
    },

    ...overrides,
  };

  return { event, container, calls };
}

function assertIgnored(f) {
  handleHorizontalTableKeyDown(f.event);

  assert.equal(f.container.scrollLeft, 300);
  assert.equal(f.calls.prevented, 0);
  assert.equal(f.calls.stopped, 0);
}

test('ArrowRight scrolls right by 120 pixels', () => {
  const f = fixture();

  handleHorizontalTableKeyDown(f.event);

  assert.equal(f.container.scrollLeft, 420);
  assert.equal(f.calls.prevented, 1);
  assert.equal(f.calls.stopped, 1);
});

test('ArrowLeft scrolls left by 120 pixels', () => {
  const f = fixture({ key: 'ArrowLeft' });

  handleHorizontalTableKeyDown(f.event);

  assert.equal(f.container.scrollLeft, 180);
  assert.equal(f.calls.prevented, 1);
  assert.equal(f.calls.stopped, 1);
});

test('held ArrowRight uses continuous repeat increments', () => {
  const f = fixture({ repeat: true });

  for (let i = 0; i < 3; i++) {
    handleHorizontalTableKeyDown(f.event);
  }

  assert.equal(f.container.scrollLeft, 492);
  assert.equal(f.calls.prevented, 3);
});

test('held ArrowLeft uses continuous repeat increments', () => {
  const f = fixture({
    key: 'ArrowLeft',
    repeat: true,
  });

  for (let i = 0; i < 3; i++) {
    handleHorizontalTableKeyDown(f.event);
  }

  assert.equal(f.container.scrollLeft, 108);
});

for (const key of [
  'ArrowUp',
  'ArrowDown',
  'Tab',
  'Enter',
  'Escape',
]) {
  test(`does not intercept ${key}`, () => {
    assertIgnored(fixture({ key }));
  });
}

for (const modifier of [
  'altKey',
  'ctrlKey',
  'metaKey',
  'shiftKey',
]) {
  test(`preserves ${modifier} keyboard shortcuts`, () => {
    assertIgnored(fixture({ [modifier]: true }));
  });
}

test('preserves previously handled keyboard events', () => {
  assertIgnored(fixture({ defaultPrevented: true }));
});

test('preserves input method composition', () => {
  assertIgnored(fixture({
    nativeEvent: { isComposing: true },
  }));
});

for (const selector of [
  'input',
  'textarea',
  'select',
  'button',
  'a',
  "[role='textbox']",
  "[role='combobox']",
  "[role='slider']",
  "[role='spinbutton']",
  "[role='button']",
  "[role='link']",
  "[role='menuitem']",
  "[role='listbox']",
  "[contenteditable]:not([contenteditable='false'])",
]) {
  test(`preserves native keyboard behaviour for ${selector}`, () => {
    assertIgnored(fixture({
      target: new MockHTMLElement(selector),
    }));
  });
}

test('preserves inherited editable content', () => {
  assertIgnored(fixture({
    target: new MockHTMLElement('', true),
  }));
});

test('does not intercept arrows when there is no overflow', () => {
  const f = fixture();

  f.container.scrollWidth = 600;

  assertIgnored(f);
});

test('ignores one-pixel overflow caused by rounding', () => {
  const f = fixture();

  f.container.scrollWidth = 601;

  assertIgnored(f);
});

test('left-click focuses an overflowing table without page scrolling', () => {
  const f = fixture();

  focusHorizontalTable(f.event);

  assert.equal(f.calls.focused, 1);
  assert.equal(f.calls.focusOptions.preventScroll, true);
  assert.equal(f.calls.prevented, 0);
});

test('right-click does not steal focus', () => {
  const f = fixture({ button: 2 });

  focusHorizontalTable(f.event);

  assert.equal(f.calls.focused, 0);
});

test('middle-click does not steal focus', () => {
  const f = fixture({ button: 1 });

  focusHorizontalTable(f.event);

  assert.equal(f.calls.focused, 0);
});

test('previously handled mouse events do not steal focus', () => {
  const f = fixture({ defaultPrevented: true });

  focusHorizontalTable(f.event);

  assert.equal(f.calls.focused, 0);
});

for (const selector of [
  'input',
  'textarea',
  'select',
  'button',
  'a',
]) {
  test(`clicking ${selector} preserves its focus`, () => {
    const f = fixture({
      target: new MockHTMLElement(selector),
    });

    focusHorizontalTable(f.event);

    assert.equal(f.calls.focused, 0);
  });
}

test('clicking editable content preserves its focus', () => {
  const f = fixture({
    target: new MockHTMLElement('', true),
  });

  focusHorizontalTable(f.event);

  assert.equal(f.calls.focused, 0);
});

test('a table without horizontal overflow does not steal focus', () => {
  const f = fixture();

  f.container.scrollWidth = 600;

  focusHorizontalTable(f.event);

  assert.equal(f.calls.focused, 0);
});

for (const [file, expected] of [
  ['./transaction-records.tsx', 1],
  ['./analyst/page.tsx', 3],
]) {
  test(`${file} wires all ${expected} keyboard-enabled table regions`, () => {
    const content = readFileSync(
      new URL(file, import.meta.url),
      'utf8',
    );

    const regions = [
      ...content.matchAll(
        /<div\b[^>]*onKeyDown=\{handleHorizontalTableKeyDown\}[^>]*>/g,
      ),
    ];

    assert.equal(regions.length, expected);

    for (const [region] of regions) {
      assert.match(region, /tabIndex=\{0\}/);
      assert.match(region, /role="region"/);
      assert.match(region, /aria-label=/);
      assert.match(region, /aria-description=/);
      assert.match(region, /overflow-x-auto/);
      assert.match(
        region,
        /onMouseDown=\{focusHorizontalTable\}/,
      );
    }
  });
}