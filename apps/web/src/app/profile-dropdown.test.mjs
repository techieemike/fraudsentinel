import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const code = ts.transpileModule(readFileSync(new URL('./profile-dropdown.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const module = { exports: {} };
const localRequire = name => name === 'react' ? { ...React, useState: () => [true, () => {}], useEffect: () => {}, useRef: () => ({ current: null }) } : require(name);
new Function('require', 'module', 'exports', code)(localRequire, module, module.exports);
function render(phoneLoginEnabled) { return renderToStaticMarkup(module.exports.default({ name: 'Account', role: 'VIEWER', phoneLoginEnabled, loggingOut: false, onLogout() {} })); }
test('unverified accounts see the verification link', () => {
  const html = render(false); assert.match(html, /href="\/verify-phone"/); assert.match(html, /Enable phone number login/); assert.doesNotMatch(html, /Phone number login enabled/);
});
test('verified accounts see a non-clickable status and no repeat-verification prompt', () => {
  const html = render(true); assert.match(html, /aria-disabled="true"[^>]*>[\s\S]*Phone number login enabled/);
  assert.doesNotMatch(html, /href="\/verify-phone"|Enable phone number login/);
  assert.match(html, /Sign out/);
});
test('missing and malformed status cannot claim verification', () => {
  for (const value of [undefined, null, 'true', 1]) {
    const html = render(value); assert.match(html, /Phone number login status unavailable/); assert.doesNotMatch(html, /Phone number login enabled|href="\/verify-phone"/);
  }
});
for (const role of ['dashboard', 'tenant', 'analyst', 'merchant', 'viewer']) {
  test(`${role} passes authenticated phone status to ProfileDropdown`, () => {
    const text = readFileSync(new URL(`./${role}/page.tsx`, import.meta.url), 'utf8');
    const source = ts.createSourceFile('page.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const props = [];
    function visit(node) {
      if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(source) === 'ProfileDropdown') {
        props.push(node.attributes.properties.find(prop => ts.isJsxAttribute(prop) && prop.name.getText(source) === 'phoneLoginEnabled'));
      }
      ts.forEachChild(node, visit);
    }
    visit(source); assert.equal(props.length, 1); assert.match(props[0]?.getText(source) || '', /user\??\.phoneLoginEnabled/);
  });
}
