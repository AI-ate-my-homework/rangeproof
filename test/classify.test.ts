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

test("source breaks are grouped by removed API or message, listing every place", () => {
  const ids = ["a", "b", "c"];
  const { causes, versions } = classified(
    [run("9", ...ids.map(pass))],
    [run("10", fail("a", removed, own(5)), fail("b", `Error while loading rule 'r': ${removed}`, own(5)), fail("c", removed, own(9)))],
  );
  assert.deepEqual(versions[0]!.failures.map((f) => f.category), ["source-break", "source-break", "source-break"]);
  assert.deepEqual(
    causes.map((c) => [c.api, c.message, c.frame.line, c.count, c.testIds]),
    [["getSourceCode", removed, 5, 3, ["a", "b", "c"]]],
  );
  assert.deepEqual(causes[0]!.sites, [{ file: "lib/rules/a.js", line: 5, count: 2 }, { file: "lib/rules/a.js", line: 9, count: 1 }]);
});

test("reading a parserServices member of undefined is the package's break, only where its frame shows it", () => {
  const lost = "Cannot read properties of undefined (reading 'esTreeNodeToTSNodeMap')";
  const stack = `TypeError: ${lost}\n    at define (lib/util/handler.js:19:46)\n    at Object.create (lib/rules/a.js:36:16)`;
  const outside = `TypeError: ${lost}\n    at f (node_modules/x/i.js:1:1)`;
  const { versions, causes } = classified(
    [run("8", pass("a"), pass("b"))],
    [run("10", fail("a", `Error while loading rule 'r': ${lost}`, stack), fail("b", lost, outside))],
  );
  assert.deepEqual(versions[0]!.failures.map((f) => f.category), ["source-break", "unknown"]);
  assert.deepEqual(causes.map((c) => [c.api, c.frame]), [["context.parserServices", { file: "lib/util/handler.js", line: 19 }]]);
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

test("the harness asking a test case for 'suggestions' is test tooling, in mocha's and jest's shape", () => {
  const asked = "Error at index 0 has suggestions. Please specify 'suggestions' property on the test error object.";
  const jest = `assert(received)\n\nExpected value to be equal to:\n  true\nReceived:\n  false\n\nMessage:\n  ${asked}`;
  const frame = "\n    at testInvalidTemplate (node_modules/eslint/lib/rule-tester/rule-tester.js:1273:14)";
  const { versions } = classified(
    [run("8", pass("mocha"), pass("jest"))],
    [run("9", fail("mocha", asked, asked + frame), fail("jest", jest, jest + frame))],
  );
  assert.deepEqual(versions[0]!.failures.map((f) => f.category), ["test-tooling", "test-tooling"]);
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

const harnessOnly = "    at assertRule (node_modules/eslint/lib/rule-tester/rule-tester.js:1:1)";
const files = ["lib/rules/a.js", "lib/rules/b.js", "tests/lib/rules/a.js", "lib/index.js"];

test("rule breaks are traced to the tested rule's file when no frame is the package's", () => {
  const functionStyle = "Rule must be an object with a `create` method";
  const noSchema = 'ESLint configuration in rule-tester is invalid: Key "rules": Key "rule-to-test/b":\n\tValue ["x"] should NOT have more than 0 items.';
  const result = classify(
    [run("9", pass("t.js :: a valid x"), pass("other"), pass("t.js :: zzz"))],
    [run("10", fail("t.js :: a valid x", functionStyle, harnessOnly), fail("other", noSchema, harnessOnly), fail("t.js :: zzz", functionStyle, harnessOnly))],
    files,
  );
  assert.ok(result.kind === "classified");
  assert.deepEqual(result.versions[0]!.failures.map((f) => [f.category, f.frame?.file]), [
    ["source-break", "lib/rules/a.js"],
    ["source-break", "lib/rules/b.js"],
    ["unknown", undefined],
  ]);
  assert.equal(result.causes.length, 2);
});

test("a rule break that crashes the run is a source break only when the rule is identified", () => {
  const crashed = (message: string): VersionRun => ({ version: "10", result: { kind: "crash", reason: "r", message, stack: harnessOnly } });
  const named = classify([run("9", pass("a"))], [crashed("AssertionError: Rule a must be an object with a `create` method")], files);
  const unnamed = classify([run("9", pass("a"))], [crashed("TypeError: Rule must be an object with a `create` method")], files);
  assert.ok(named.kind === "classified" && unnamed.kind === "classified");
  assert.deepEqual([named.versions[0]!.status, named.causes[0]?.frame], ["crash", { file: "lib/rules/a.js", line: 0 }]);
  assert.deepEqual([unnamed.versions[0]!.failures[0]!.category, unnamed.causes], ["crash", []]);
});

test("every removed context API is a source break in the package's frame", () => {
  const messages = [
    "getSourceCode", "getFilename", "getPhysicalFilename", "getScope", "getAncestors",
    "getDeclaredVariables", "markVariableAsUsed", "getCwd", "isSpaceBetweenTokens",
  ].map((name) => `context.${name} is not a function`);
  messages.push("Cannot destructure property 'program' of 'context.parserServices' as it is undefined.");
  const { versions } = classified(
    [run("9", ...messages.map(pass))],
    [run("10", ...messages.map((message) => fail(message, message, own(5))))],
  );
  assert.deepEqual(versions[0]!.failures.map((f) => f.category), messages.map(() => "source-break"));
});

test("source frames exclude tests, dependencies and node internals", () => {
  assert.deepEqual(sourceFrame("    at run (shim/rule-tester-convert.cjs:1:1)\n    at f (lib/a.js:2:1)"), { file: "lib/a.js", line: 2 });
  assert.deepEqual(sourceFrame("    at node:internal/x:1:1\n    at ./lib/a.js:3:4"), { file: "lib/a.js", line: 3 });
  assert.equal(sourceFrame("    at f (/elsewhere/a.js:1:1)\n    at g (lib/a.js:1:1)"), undefined);
  for (const path of ["tests/a.js", "__tests__/x-test.js", "a.spec.ts", "src/test.js"]) assert.ok(isTestPath(path), path);
  for (const path of ["lib/rules/no-conditional-in-test.js", "lib/testing.js"]) assert.ok(!isTestPath(path), path);
});
