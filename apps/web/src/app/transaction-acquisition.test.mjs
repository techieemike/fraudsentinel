import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const { NextRequest } = require("next/server");

function read(path) {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

function loadFunctions(path, names) {
  const source = ts.createSourceFile(
    path,
    read(path),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );

  const found = new Map();

  function visit(node) {
    if (
      ts.isFunctionDeclaration(node) &&
      names.includes(node.name?.text)
    ) {
      found.set(node.name.text, node.getText(source));
    }

    ts.forEachChild(node, visit);
  }

  visit(source);

  for (const name of names) {
    assert.ok(found.has(name), `Missing function: ${name}`);
  }

  const code = ts.transpileModule(
    names.map(name => found.get(name)).join("\n"),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022
      }
    }
  ).outputText;

  return new Function(
    code + "\nreturn {" + names.join(",") + "};"
  )();
}

const admin = loadFunctions(
  "./tenant/transaction-acquisition.tsx",
  [
    "isClassified",
    "hasPendingEscalation",
    "isActive",
    "canAcquire"
  ]
);

const analyst = loadFunctions(
  "./analyst/page.tsx",
  [
    "effectiveReviewStatus",
    "canInvestigate",
    "canCloseReview",
    "reviewActionLabel"
  ]
);

const risks = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function transaction(changes = {}) {
  return {
    id: "txn-1",
    transactionRef: "TXN-001",
    riskLevel: "LOW",
    reviewStatus: "OPEN",
    acquiredById: null,
    acquiredAt: null,
    acquiredBy: null,
    escalations: [],
    investigationNotes: [],
    ...changes
  };
}

// Administrator acquisition eligibility.

for (const riskLevel of risks) {
  test(`administrator can acquire ${riskLevel} risk`, () => {
    assert.equal(
      admin.canAcquire(transaction({ riskLevel })),
      true
    );
  });
}

for (const reviewStatus of [
  "IN_PROGRESS",
  "INVESTIGATED",
  "ESCALATED"
]) {
  test(`administrator can acquire ${reviewStatus} case`, () => {
    assert.equal(
      admin.canAcquire(transaction({ reviewStatus })),
      true
    );
  });
}

test("closed transactions cannot be acquired", () => {
  assert.equal(
    admin.canAcquire(transaction({ reviewStatus: "CLOSED" })),
    false
  );
});

test("unclassified transactions cannot be acquired", () => {
  assert.equal(
    admin.canAcquire(transaction({ riskLevel: null })),
    false
  );
});

test("already acquired transactions cannot be acquired again", () => {
  assert.equal(
    admin.canAcquire(transaction({ acquiredById: "admin-1" })),
    false
  );
});

test("missing ownership information fails closed", () => {
  assert.equal(
    admin.canAcquire(transaction({ acquiredById: undefined })),
    false
  );
});

test("pending escalation remains detectable", () => {
  assert.equal(
    admin.hasPendingEscalation(
      transaction({
        escalations: [{ status: "PENDING" }]
      })
    ),
    true
  );

  assert.equal(
    admin.hasPendingEscalation(
      transaction({ reviewStatus: "ESCALATED" })
    ),
    true
  );

  assert.equal(
    admin.hasPendingEscalation(transaction()),
    false
  );
});

// Analyst investigation and closure eligibility.

for (const riskLevel of risks) {
  test(`analyst can investigate unowned ${riskLevel} risk`, () => {
    assert.equal(
      analyst.canInvestigate(transaction({ riskLevel })),
      true
    );
  });

  test(`analyst cannot investigate acquired ${riskLevel} risk`, () => {
    const row = transaction({
      riskLevel,
      acquiredById: "admin-1",
      reviewStatus: "IN_PROGRESS"
    });

    assert.equal(analyst.canInvestigate(row), false);
    assert.equal(analyst.canCloseReview(row), false);
    assert.equal(analyst.reviewActionLabel(row), "Admin acquired");
  });

  test(`analyst closure policy for ${riskLevel}`, () => {
    assert.equal(
      analyst.canCloseReview(transaction({ riskLevel })),
      ["LOW", "MEDIUM"].includes(riskLevel)
    );
  });
}

test("released transaction becomes available to analyst", () => {
  const owned = transaction({
    reviewStatus: "IN_PROGRESS",
    acquiredById: "admin-1"
  });

  assert.equal(analyst.canInvestigate(owned), false);

  const released = {
    ...owned,
    acquiredById: null,
    acquiredAt: null,
    acquiredBy: null
  };

  assert.equal(analyst.canInvestigate(released), true);
  assert.equal(
    analyst.reviewActionLabel(released),
    "Continue review"
  );
});

test("analyst cannot modify pending escalation", () => {
  const row = transaction({
    escalations: [{ status: "PENDING" }]
  });

  assert.equal(analyst.effectiveReviewStatus(row), "ESCALATED");
  assert.equal(analyst.canInvestigate(row), false);
  assert.equal(analyst.canCloseReview(row), false);
});

test("closed acquired transaction remains closed", () => {
  const row = transaction({
    reviewStatus: "CLOSED",
    acquiredById: "admin-1"
  });

  assert.equal(analyst.canInvestigate(row), false);
  assert.equal(analyst.reviewActionLabel(row), "Closed");
});

test("analyst fails closed when ownership is missing", () => {
  const row = transaction({ acquiredById: undefined });

  assert.equal(analyst.canInvestigate(row), false);
  assert.equal(
    analyst.reviewActionLabel(row),
    "Ownership unavailable"
  );
});

// Execute the actual BFF handlers with mocked upstream requests.

function proxyHarness(action, options = {}) {
  const {
    signedIn = true,
    upstreamStatus = 200,
    configured = true,
    networkFailure = false
  } = options;

  const code = ts.transpileModule(
    read(`./api/transactions/[id]/${action}/route.ts`),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS
      }
    }
  ).outputText;

  const calls = [];
  const module = { exports: {} };

  const localRequire = name => {
    if (name === "next/headers") {
      return {
        cookies: async () => ({
          get: key =>
            signedIn && key === "fs_access_token"
              ? { value: "fixture-session" }
              : undefined
        })
      };
    }

    return require(name);
  };

  const result = transaction({
    reviewStatus: "IN_PROGRESS",
    acquiredById: action === "acquire" ? "admin-1" : null
  });

  new Function(
    "require",
    "module",
    "exports",
    "process",
    "fetch",
    code
  )(
    localRequire,
    module,
    module.exports,
    {
      env: configured
        ? { API_INTERNAL_URL: "http://127.0.0.1:3300/" }
        : {}
    },
    async (url, requestOptions) => {
      calls.push({ url, options: requestOptions });

      if (networkFailure) {
        throw new Error("Mock upstream unavailable");
      }

      return Response.json(
        upstreamStatus === 200
          ? result
          : { message: "private-upstream-error" },
        { status: upstreamStatus }
      );
    }
  );

  return {
    calls,
    result,
    run(id = "txn-1", origin = "http://localhost:3001") {
      return module.exports.PATCH(
        new NextRequest(
          `http://localhost:3001/api/transactions/txn-1/${action}`,
          {
            method: "PATCH",
            headers: origin === null ? {} : { origin }
          }
        ),
        { params: Promise.resolve({ id }) }
      );
    }
  };
}

for (const action of ["acquire", "release"]) {
  test(`${action} proxy forwards authenticated PATCH`, async () => {
    const h = proxyHarness(action);
    const response = await h.run();

    assert.equal(response.status, 200);
    assert.equal(h.calls.length, 1);

    assert.equal(
      h.calls[0].url,
      `http://127.0.0.1:3300/api/v1/transactions/txn-1/${action}`
    );

    assert.equal(h.calls[0].options.method, "PATCH");
    assert.equal(
      h.calls[0].options.headers.Authorization,
      "Bearer fixture-session"
    );

    assert.equal(h.calls[0].options.cache, "no-store");
    assert.equal(h.calls[0].options.body, undefined);
    assert.ok(h.calls[0].options.signal instanceof AbortSignal);

    assert.deepEqual(
      await response.json(),
      { transaction: h.result }
    );
  });

  test(`${action} requires authentication`, async () => {
    const h = proxyHarness(action, { signedIn: false });

    assert.equal((await h.run()).status, 401);
    assert.equal(h.calls.length, 0);
  });

  test(`${action} rejects cross-origin requests`, async () => {
    const h = proxyHarness(action);

    assert.equal(
      (await h.run("txn-1", "https://attacker.invalid")).status,
      403
    );

    assert.equal(h.calls.length, 0);
  });

  test(`${action} rejects missing origin`, async () => {
    const h = proxyHarness(action);

    assert.equal((await h.run("txn-1", null)).status, 403);
    assert.equal(h.calls.length, 0);
  });

  test(`${action} rejects invalid identifiers`, async () => {
    const h = proxyHarness(action);

    for (const id of ["", "../users", "a/b", "x".repeat(129)]) {
      assert.equal((await h.run(id)).status, 400);
    }

    assert.equal(h.calls.length, 0);
  });

  test(`${action} requires configured upstream`, async () => {
    const h = proxyHarness(action, { configured: false });

    assert.equal((await h.run()).status, 500);
    assert.equal(h.calls.length, 0);
  });

  for (const upstreamStatus of [400, 401, 403, 404, 409, 500]) {
    test(`${action} preserves upstream ${upstreamStatus}`, async () => {
      const h = proxyHarness(action, { upstreamStatus });
      const response = await h.run();

      assert.equal(response.status, upstreamStatus);
      assert.equal(h.calls.length, 1);

      const body = await response.json();

      assert.doesNotMatch(
        JSON.stringify(body),
        /private-upstream-error|fixture-session/
      );

      if (upstreamStatus === 401) {
        assert.match(
          response.headers.get("set-cookie") ?? "",
          /fs_access_token=/
        );
      }
    });
  }

  test(`${action} handles unavailable upstream`, async () => {
    const h = proxyHarness(action, { networkFailure: true });

    assert.equal((await h.run()).status, 502);
    assert.equal(h.calls.length, 1);
  });
}

// Static integration contracts.

test("administrator records expose critical acquisition queue", () => {
  const source = read("./transaction-records.tsx");

  assert.match(source, /Critical acquisition queue/);
  assert.match(source, /administratorId\s*&&/);
  assert.match(source, /row\.acquiredById\s*===\s*null/);
});

test("critical acquisition receives a distinct action label", () => {
  const source = read("./tenant/transaction-acquisition.tsx");

  assert.match(source, /Acquire critical/);
});

test("tenant administrator controls receive administrator identity", () => {
  const source = read("./tenant/page.tsx");

  assert.match(
    source,
    /administratorId=\{user\?\.role === "ADMIN" \? user\.id : undefined\}/
  );
});

for (const role of ["merchant", "viewer"]) {
  test(`${role} transaction records remain read-only`, () => {
    const source = read(`./${role}/page.tsx`);
    const records = source.match(/<TransactionRecords\b[^>]*\/>/g);

    assert.ok(records?.length);

    for (const component of records) {
      assert.doesNotMatch(component, /administratorId=/);
    }

    assert.doesNotMatch(source, /<TransactionAcquisition\b/);
  });
}

test("escalation decision buttons enforce ownership eligibility", () => {
  const source = read("./tenant/escalation-management.tsx");

  const guards = source.match(
    /disabled=\{!canResolve \|\| decisionLoading !== null \|\| resolution\.trim\(\)\.length < 5\}/g
  );

  assert.equal(guards?.length, 2);
});