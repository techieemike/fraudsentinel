import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const { NextRequest, NextResponse } = require("next/server");
const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("page.tsx", page, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let handler;
function findHandler(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === "handleSubmit") handler = node.getText(source);
  ts.forEachChild(node, findHandler);
}
findHandler(source);
assert.ok(handler);
const initial = { name: "Invited Analyst", email: "analyst@example.com", phone: "+2348012345678", role: "ANALYST" };
const invitation = { id: "invite-a", deliveryStatus: "QUEUED", expiresAt: "2030-01-01T12:00:00Z" };

function formHarness(form = initial, result = { invitation }, status = 201, editingUser = null) {
  const state = {};
  const requests = [];
  const context = {
    form, editingUser, saving: false, INITIAL_FORM: initial,
    ROLE_OPTIONS: ["ANALYST", "MERCHANT_OWNER", "VIEWER"].map((value) => ({ value })),
    setFormError: (value) => { state.error = value; },
    setError: () => {},
    setSuccess: (value) => { state.success = value; },
    setSaving: () => {},
    setModalOpen: (value) => { state.modalOpen = value; },
    setEditingUser: () => {},
    setForm: () => {},
    loadUsers: async () => { state.reloaded = true; },
    getErrorMessage: (body, fallback) => body?.message || fallback,
    window: { location: { replace: () => { state.redirected = true; } } },
    fetch: async (url, options) => {
      requests.push({ url, ...options });
      return Response.json(result, { status });
    },
  };
  const compiled = ts.transpileModule(handler, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const run = new Function(...Object.keys(context), compiled + "\nreturn handleSubmit;")(...Object.values(context));
  return { run: () => run({ preventDefault() {} }), state, requests };
}

test("creation submits contacts without credentials and reports queued expiration", async () => {
  const h = formHarness();
  await h.run();
  assert.equal(h.requests[0].url, "/api/users");
  assert.deepEqual(JSON.parse(h.requests[0].body), initial);
  assert.match(h.state.success, /Invitation queued.*Expires/);
  assert.match(h.state.success, /2030/);
  assert.equal(h.state.modalOpen, false);
  assert.equal(h.state.reloaded, true);
});

test("invalid E.164 phone blocks submission", async () => {
  const h = formHarness({ ...initial, phone: "08012345678" });
  await h.run();
  assert.equal(h.requests.length, 0);
  assert.match(h.state.error, /E.164/);
});

test("API conflicts remain visible in the modal", async () => {
  const h = formHarness(initial, { message: "An invitation already exists." }, 409);
  await h.run();
  assert.equal(h.state.error, "An invitation already exists.");
  assert.equal(h.state.modalOpen, undefined);
});

test("role edits preserve PATCH without requiring an old missing phone", async () => {
  const h = formHarness({ ...initial, phone: "", role: "VIEWER" }, {}, 200, { id: "user-a" });
  await h.run();
  assert.equal(h.requests[0].method, "PATCH");
  assert.equal(h.requests[0].url, "/api/users/user-a");
  assert.deepEqual(JSON.parse(h.requests[0].body), { role: "VIEWER" });
});

test("account-style success is rejected rather than claiming an active account", async () => {
  const h = formHarness(initial, { user: { isActive: true } });
  await h.run();
  assert.match(h.state.error, /invalid invitation response/);
  assert.equal(h.state.modalOpen, undefined);
});

const routeSource = readFileSync(new URL("../../api/users/route.ts", import.meta.url), "utf8");
const routeCode = ts.transpileModule(routeSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function proxyHarness(upstream = { invitation }) {
  const requests = [];
  const compiledModule = { exports: {} };
  const localRequire = (name) => name === "next/headers"
    ? { cookies: async () => ({ get: () => ({ value: "test-session" }) }) }
    : name === "next/server" ? { NextResponse } : require(name);
  new Function("require", "module", "exports", "process", "fetch", routeCode)(
    localRequire, compiledModule, compiledModule.exports,
    { env: { API_INTERNAL_URL: "http://127.0.0.1:3300" } },
    async (url, options) => { requests.push({ url, ...options }); return Response.json(upstream, { status: 201 }); },
  );
  return {
    requests,
    post: (body) => compiledModule.exports.POST(new NextRequest("http://localhost:3001/api/users", {
      method: "POST", headers: { Origin: "http://localhost:3001", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })),
  };
}

test("proxy forwards invitation details and strips unexpected upstream secrets", async () => {
  const h = proxyHarness({ invitation: { ...invitation, token: "never-return", password: "never-return" } });
  const response = await h.post(initial);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { invitation });
  assert.deepEqual(JSON.parse(h.requests[0].body), initial);
});

for (const changes of [{ phone: "" }, { phone: "08012345678" }, { role: "ADMIN" }, { password: "forbidden" }]) {
  test("proxy rejects invalid creation details " + JSON.stringify(changes), async () => {
    const h = proxyHarness();
    assert.equal((await h.post({ ...initial, ...changes })).status, 400);
    assert.equal(h.requests.length, 0);
  });
}
