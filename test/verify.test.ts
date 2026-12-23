import assert from "node:assert/strict";
import { test } from "node:test";
import type { Cause, RunResult, VersionRun } from "../src/classify.ts";
import type { TestResult } from "../src/reports.ts";
import { type FileChange, type FixEvidence, verifyFix } from "../src/verify.ts";

const message = "x is not a function";
const pass = (testId: string): TestResult => ({ testId, passed: true, message: "", stack: "" });
const broken = (testId: string, line = 5): TestResult => ({
  testId,
  passed: false,
  message,
  stack: `TypeError: ${message}\n    at f (lib/a.js:${line}:1)`,
});
const run = (version: string, ...results: TestResult[]): VersionRun => ({ version, result: { kind: "report", results } });
const causeAt = (api: string, file: string, line: number, testIds: string[]): Cause => ({
  api,
  message: api,
  frame: { file, line },
  sites: [{ file, line, count: 1 }],
  count: 1,
  testIds,
  versions: ["10"],
});
const cause: Cause = causeAt(message, "lib/a.js", 5, ["a"]);
const source: FileChange = { path: "lib/a.js", before: "old", after: "new" };

const good: FixEvidence = {
  cause,
  before: [run("9", pass("a"), pass("b")), run("10", broken("a"), pass("b"))],
  after: [run("9", pass("a"), pass("b")), run("10", pass("a"), pass("b"))],
  changes: [source],
  baselineVersions: ["9"],
};

function reasons(evidence: Partial<FixEvidence>): string {
  const verdict = verifyFix({ ...good, ...evidence });
  assert.equal(verdict.accepted, false);
  return verdict.accepted ? "" : verdict.reasons.join("\n");
}

const afterTen = (...results: TestResult[]) => [good.after[0]!, run("10", ...results)];

test("a clean fix is accepted", () => {
  assert.deepEqual(verifyFix(good), { accepted: true });
});

test("remaining failures of the cause are found even when lines move", () => {
  assert.match(reasons({ after: afterTen(broken("a", 8), pass("b")) }), /targeted cause remain/);
  assert.match(reasons({ after: afterTen(pass("a"), broken("b", 8)) }), /targeted cause remain/);
});

test("regressions on any version and shrunken counts are rejected", () => {
  const regressed = reasons({ after: [run("9", pass("a"), { ...broken("b"), message: "other" }), good.after[1]!] });
  assert.match(regressed, /9: passed before, now fails: b/);
  const shrunk = reasons({ after: afterTen(pass("a")) });
  assert.match(shrunk, /count shrank from 2 to 1/);
  assert.match(shrunk, /no longer passes or is missing: b/);
});

test("unknown results are rejected, not passed", () => {
  const crash: RunResult = { kind: "crash", reason: "r", message: "boom", stack: "" };
  assert.match(reasons({ after: [good.after[0]!, { version: "10", result: crash }] }), /after the fix: crash/);
  assert.match(reasons({ after: [good.after[0]!] }), /10: not retested/);
  assert.match(reasons({ before: [good.before[0]!, { version: "10", result: crash }] }), /cannot compare/);
  assert.match(reasons({ after: [...good.after, run("11", pass("a"))] }), /11: no run before/);
  assert.match(reasons({ before: good.after }), /not observed/);
  assert.match(reasons({ changes: [] }), /diff is empty/);
});

test("the diff may not touch tests, lockfiles or the peer range", () => {
  const manifest = (peer: string, version: string) => JSON.stringify({ version, peerDependencies: { eslint: peer } });
  const found = reasons({
    changes: [
      { path: "tests/a.js", before: "", after: "x" },
      { path: "lib/b.js", oldPath: "__tests__/b.js", before: "", after: "" },
      { path: "package-lock.json", before: "{}", after: "{}" },
      { path: "package.json", before: manifest("^9", "1"), after: manifest("^9 || ^10", "1") },
      { path: "sub/package.json", before: "{}", after: "not json" },
    ],
  });
  for (const expected of [/test file tests\/a\.js/, /test file __tests__/, /lockfile package-lock/, /peer range in package\.json/, /cannot read sub/]) {
    assert.match(found, expected);
  }
  const bump = { path: "package.json", before: manifest("^9", "1"), after: manifest("^9", "2") };
  assert.deepEqual(verifyFix({ ...good, changes: [source, bump] }), { accepted: true });
});

const crashed = (version: string): VersionRun => ({
  version,
  result: { kind: "crash", reason: "no report", message: "TypeError: Rule must be an object with a `create` method", stack: "" },
});
const noCreate = "Rule must be an object with a `create` method";
const crashFix: FixEvidence = {
  cause: causeAt("function-style rules", "lib/rules/a.js", 0, [""]),
  before: [run("8", pass("a"), pass("b")), crashed("10")],
  after: [run("8", pass("a"), pass("b")), run("10", pass("a"), { ...broken("b"), message: "other" })],
  changes: [source],
  baselineVersions: ["8"],
};

test("a crash fix is accepted once every crashed version reports, even with other failures", () => {
  assert.deepEqual(verifyFix(crashFix), { accepted: true });
});

test("a crash fix needs the crash gone, a full baseline and at least its test count", () => {
  const refused = (after: VersionRun[], expected: RegExp) => {
    const verdict = verifyFix({ ...crashFix, after });
    assert.match(verdict.accepted ? "" : verdict.reasons.join("\n"), expected);
  };
  const [eight, ten] = crashFix.after as [VersionRun, VersionRun];
  refused([eight, crashed("10")], /after the fix: crash/);
  refused([eight, run("10", pass("a"))], /1 tests, the baseline has 2/);
  refused([eight, run("10", pass("a"), { ...broken("b"), message: noCreate })], /targeted cause remain/);
  refused([run("8", pass("a"), broken("b")), ten], /baseline does not fully pass/);
});

test("the adapter is never part of a fix", () => {
  for (const path of [".rp-shim/rule-tester-adapter.cjs", ".rp-counts.json"]) {
    assert.match(reasons({ changes: [source, { path, before: null, after: "x" }] }), /test adapter/);
  }
});

test("a group needs zero failures at every place; the next error there is left for later", () => {
  const at = (testId: string, file: string, error = "context.getScope is not a function"): TestResult => ({
    testId,
    passed: false,
    message: error,
    stack: `TypeError: ${error}\n    at f (${file}:1:1)`,
  });
  const group: Cause = {
    ...causeAt("getScope", "lib/a.js", 1, ["a", "b"]),
    sites: [{ file: "lib/a.js", line: 1, count: 1 }, { file: "lib/b.js", line: 1, count: 1 }],
  };
  const evidence: FixEvidence = {
    ...good,
    cause: group,
    before: [run("9", pass("a"), pass("b")), run("10", at("a", "lib/a.js"), at("b", "lib/b.js"))],
  };
  const exposed = at("b", "lib/b.js", "context.getSourceCode is not a function");
  assert.deepEqual(verifyFix({ ...evidence, after: afterTen(pass("a"), exposed) }), { accepted: true });
  const half = verifyFix({ ...evidence, after: afterTen(pass("a"), at("b", "lib/b.js")) });
  assert.match(half.accepted ? "" : half.reasons.join(), /1 failure\(s\) of the targeted cause remain/);
});

test("every reason is returned", () => {
  const verdict = verifyFix({ ...good, after: afterTen(broken("a")), changes: [{ path: "yarn.lock", before: "", after: "x" }] });
  assert.ok(!verdict.accepted && verdict.reasons.length >= 4, JSON.stringify(verdict));
});
