import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import ts from "typescript";

const adminSource = readFileSync(
  resolve("src/app/tenant/transaction-acquisition.tsx"),
  "utf8",
);

const analystSource = readFileSync(
  resolve("src/app/analyst/page.tsx"),
  "utf8",
);

const routeSource = readFileSync(
  resolve("src/app/api/transactions/[id]/reopen/route.ts"),
  "utf8",
);

function loadEligibility(source, filename) {
  const ast = ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

  const declarations = ast.statements.filter(
    (node) =>
      ts.isFunctionDeclaration(node) &&
      node.name?.text === "canReopen",
  );

  assert.equal(
    declarations.length,
    1,
    "Expected exactly one reopening eligibility function",
  );

  const compiled = ts.transpileModule(
    declarations[0].getText(ast),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
      },
    },
  ).outputText;

  const eligibility = vm.runInNewContext(
    `${compiled}\ncanReopen;`,
  );

  assert.equal(typeof eligibility, "function");

  return eligibility;
}

const adminCanReopen = loadEligibility(
  adminSource,
  "transaction-acquisition.tsx",
);

const analystCanReopen = loadEligibility(
  analystSource,
  "analyst-page.tsx",
);

function eligible(overrides = {}) {
  return {
    id: "transaction-low-001",
    riskLevel: "LOW",
    decision: "ALLOW",
    reviewStatus: "CLOSED",
    acquiredById: null,
    acquiredAt: null,
    reviewedById: null,
    reviewedAt: null,
    reviewedNote: null,
    investigationNotes: [],
    escalations: [],
    ...overrides,
  };
}

const deniedCases = [
  ["MEDIUM risk", { riskLevel: "MEDIUM" }],
  ["HIGH risk", { riskLevel: "HIGH" }],
  ["CRITICAL risk", { riskLevel: "CRITICAL" }],
  ["unclassified risk", { riskLevel: null }],
  ["missing risk", { riskLevel: undefined }],
  ["REVIEW decision", { decision: "REVIEW" }],
  ["missing decision", { decision: undefined }],
  ["OPEN status", { reviewStatus: "OPEN" }],
  ["IN_PROGRESS status", { reviewStatus: "IN_PROGRESS" }],
  ["INVESTIGATED status", { reviewStatus: "INVESTIGATED" }],
  ["ESCALATED status", { reviewStatus: "ESCALATED" }],
  ["administrator ownership", { acquiredById: "admin-001" }],
  ["acquisition timestamp", { acquiredAt: "2026-11-29T10:00:00Z" }],
  ["previous reviewer", { reviewedById: "analyst-001" }],
  ["previous review timestamp", { reviewedAt: "2026-11-29T10:00:00Z" }],
  ["previous review note", { reviewedNote: "Previously reviewed" }],
  ["existing investigation notes", {
    investigationNotes: [{ id: "note-001" }],
  }],
  ["existing escalation", {
    escalations: [{ id: "esc-001", status: "RESOLVED" }],
  }],
  ["pending escalation", {
    escalations: [{ id: "esc-002", status: "PENDING" }],
  }],
  ["missing ownership metadata", { acquiredById: undefined }],
  ["missing acquisition timestamp", { acquiredAt: undefined }],
  ["missing reviewer metadata", { reviewedById: undefined }],
  ["missing review timestamp", { reviewedAt: undefined }],
  ["missing review note metadata", { reviewedNote: undefined }],
  ["missing investigation history", { investigationNotes: undefined }],
  ["missing escalation history", { escalations: undefined }],
  ["invalid investigation history", { investigationNotes: {} }],
  ["invalid escalation history", { escalations: null }],
];

for (const [role, canReopen] of [
  ["Administrator", adminCanReopen],
  ["Analyst", analystCanReopen],
]) {
  test(`${role}: eligible automatically closed LOW transaction`, () => {
    assert.equal(canReopen(eligible()), true);
  });

  for (const [name, overrides] of deniedCases) {
    test(`${role}: denies ${name}`, () => {
      assert.equal(canReopen(eligible(overrides)), false);
    });
  }

  test(`${role}: eligibility does not mutate transaction`, () => {
    const transaction = eligible();
    const before = JSON.stringify(transaction);

    canReopen(transaction);

    assert.equal(JSON.stringify(transaction), before);
  });
}

test("Administrator: reopening requires loaded transaction details", () => {
  assert.ok(adminSource.includes("details && canReopen(current)"));
});

test("Administrator: fresh eligibility check before mutation", () => {
  assert.ok(
    adminSource.includes(
      'action === "reopen" && !canReopen(latest)',
    ),
  );
});

test("Administrator: mandatory reopening reason", () => {
  assert.ok(adminSource.includes("!cleanNote || cleanNote.length > 1000"));
});

test("Administrator: PATCH reopening endpoint", () => {
  assert.ok(adminSource.includes('`${base}/reopen`'));
  assert.ok(adminSource.includes('method: "PATCH"'));
  assert.ok(adminSource.includes("reason: cleanNote"));
});

test("Administrator: existing acquisition and review controls retained", () => {
  assert.ok(adminSource.includes("function canAcquire("));
  assert.ok(adminSource.includes("Save note"));
  assert.ok(adminSource.includes("Close review"));
});

test("Analyst: fresh reopening eligibility verification", () => {
  assert.ok(analystSource.includes("!canReopen(latest)"));
});

test("Analyst: reopening uses existing investigation modal", () => {
  assert.ok(
    analystSource.includes("canReopen(investigatingTransaction)"),
  );
  assert.ok(
    analystSource.includes('void submitUnifiedReview("reopen")'),
  );
});

test("Analyst: PATCH reopening endpoint and reason", () => {
  assert.ok(
    analystSource.includes(
      '/api/transactions/${encodeURIComponent(transaction.id)}/reopen',
    ),
  );
  assert.ok(analystSource.includes("{ reason: note }"));
  assert.ok(
    analystSource.includes(
      'action === "close" || action === "reopen" ? "PATCH" : "POST"',
    ),
  );
});

test("Analyst: reopening response status verified", () => {
  assert.ok(
    analystSource.includes(
      'updated.reviewStatus !== "IN_PROGRESS"',
    ),
  );
});

test("Analyst: existing review actions retained", () => {
  for (const action of ["save", "close", "escalate"]) {
    assert.ok(
      analystSource.includes(
        `void submitUnifiedReview("${action}")`,
      ),
    );
  }
});

test("Analyst: dashboard refresh workflow retained", () => {
  assert.ok(analystSource.includes("loadStats(),"));
  assert.ok(analystSource.includes("loadPendingEscalations(),"));
});

test("Reopening API: PATCH handler exported", () => {
  assert.match(
    routeSource,
    /export\s+async\s+function\s+PATCH\s*\(/,
  );
});

test("Reopening API: authenticated forwarding", () => {
  assert.ok(routeSource.includes("fs_access_token"));
  assert.ok(routeSource.includes("Authorization"));
  assert.ok(routeSource.includes("Bearer"));
});

test("Reopening API: upstream reopening endpoint", () => {
  assert.ok(routeSource.includes("/reopen"));
  assert.ok(routeSource.includes('method: "PATCH"'));
});

test("Reopening API: request reason forwarded", () => {
  assert.match(
    routeSource,
    /JSON\.stringify\(\s*\{\s*reason\s*\}\s*\)/,
  );
});