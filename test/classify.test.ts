import assert from "node:assert/strict";
import { test } from "node:test";
import { classify, isTestPath, type RunResult, sourceFrame, type VersionRun } from "../src/classify.ts";
import type { TestResult } from "../src/reports.ts";

const pass = (testId: string): TestResult => ({ testId, passed: true, message: "", stack: "" });
const fail = (testId: string, message: string, stack = ""): TestResult => ({ testId, passed: false, message, stack });
const run = (version: string, ...results: TestResult[]): VersionRun => ({ version, result: { kind: "report", results } });

const removed = "context.getSourceCode is not a function";
const own = (line: number) =>
  [
    `TypeError: ${removed}`,
    "    roughly at RuleTester.run.valid (/abs/tests/a.js:30)",
    "    at RuleTester.run (tests/a.js:27:12)",
    `    at Object.create (lib/rules/a.js:${line}:32)`,
    "    at runRules (node_modules/eslint/lib/linter/linter.js:562:31)",
  ].join("\n");

function classified(baseline: VersionRun[], newer: VersionRun[]) {
  const result = classify(baseline, newer);
  assert.equal(result.kind, "classified", JSON.stringify(result));
  if (result.kind !== "classified") throw new Error("unreachable");
  return result;
}

test("source breaks are grouped by message and own frame", () => {
  const ids = ["a", "b", "c"];
  const { causes, versions } = classified(
    [run("9", ...ids.map(pass))],
    [run("10", fail("a", removed, own(5)), fail("b", `Error while loading rule 'r': ${removed}`, own(5)), fail("c", removed, own(9)))],
  );
  assert.deepEqual(versions[0]!.failures.map((f) => f.category), ["source-break", "source-break", "source-break"]);
  assert.deepEqual(
    causes.map((c) => [c.message, c.frame.line, c.count, c.testIds]),
    [[removed, 5, 2, ["a", "b"]], [removed, 9, 1, ["c"]]],
  );
});

test("baseline failures are pre-existing and never breaks", () => {
  const result = classified([run("9", fail("a", "old"), pass("b"))], [run("10", fail("a", removed, own(1)), pass("b"))]);
  assert.deepEqual(result.preExisting, ["a"]);
  assert.equal(result.versions[0]!.status, "clean");
  assert.deepEqual(result.causes, []);
});

test("a repeated title excuses only as many failures as the baseline had", () => {
  const { versions } = classified(
    [run("9", fail("a", "old"), pass("a"))],
    [run("10", fail("a", removed, own(1)), fail("a", "old"))],
  );
  assert.deepEqual(versions[0]!.failures.map((f) => f.message), [removed]);
});

test("test-tooling and unknown failures are not source breaks", () => {
  const harness = "    at assertErrors (node_modules/eslint/lib/rule-tester/rule-tester.js:455:13)";
  const inside = "    at addGlobals (node_modules/eslint/lib/source-code.js:262:15)\n    at f (lib/a.js:1:1)";
  const { versions, causes } = classified(
    [run("9", pass("tooling"), pass("dependency"), pass("assertion"))],
    [
      run(
        "10",
        fail("tooling", "Invalid error property name 'type'. Expected one of ['message'].", harness),
        fail("dependency", "scopeManager.addGlobals is not a function", inside),
        fail("assertion", "Should have 1 error but had 2", own(1)),
      ),
    ],
  );
  assert.deepEqual(versions[0]!.failures.map((f) => f.category), ["test-tooling", "unknown", "unknown"]);
  assert.deepEqual(causes, []);
});

test("install failures, crashes and missing tests are never clean", () => {
  const broken = (version: string, result: RunResult) => ({ version, result });
  const { versions } = classified(
    [run("9", pass("a"), pass("b"))],
    [
      broken("10", { kind: "install-failure", message: "ERESOLVE" }),
      broken("11", { kind: "crash", reason: "no report", message: "boom", stack: "" }),
      run("12", pass("a")),
    ],
  );
  assert.deepEqual(versions.map((v) => v.status), ["install-failure", "crash", "unknown"]);
  assert.deepEqual(versions.map((v) => v.failures[0]?.category), ["install-failure", "crash", undefined]);
  assert.deepEqual(versions[2]!.missing, ["b"]);
});

test("an unusable or absent baseline gives unknown", () => {
  const bad: VersionRun = { version: "9", result: { kind: "install-failure", message: "x" } };
  assert.equal(classify([bad], [run("10", pass("a"))]).kind, "unknown");
  assert.equal(classify([], [run("10", pass("a"))]).kind, "unknown");
  assert.equal(classify([run("9", pass("a"))], []).kind, "unknown");
});

test("source frames exclude tests, dependencies and node internals", () => {
  assert.deepEqual(sourceFrame("    at node:internal/x:1:1\n    at ./lib/a.js:3:4"), { file: "lib/a.js", line: 3 });
  assert.equal(sourceFrame("    at f (/elsewhere/a.js:1:1)\n    at g (lib/a.js:1:1)"), undefined);
  for (const path of ["tests/a.js", "__tests__/x-test.js", "a.spec.ts", "src/test.js"]) assert.ok(isTestPath(path), path);
  for (const path of ["lib/rules/no-conditional-in-test.js", "lib/testing.js"]) assert.ok(!isTestPath(path), path);
});
