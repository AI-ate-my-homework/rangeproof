import assert from "node:assert/strict";
import { test } from "node:test";
import { parseReport, type ReportOutcome } from "../src/reports.ts";

function results(outcome: ReportOutcome) {
  assert.equal(outcome.kind, "report", JSON.stringify(outcome));
  return outcome.kind === "report" ? outcome.results : [];
}

function crashReason(outcome: ReportOutcome): string {
  assert.equal(outcome.kind, "crash", JSON.stringify(outcome));
  return outcome.kind === "crash" ? outcome.reason : "";
}

const stack = "TypeError: x is not a function\n    at f (/work/cell/lib/a.js:1:2)";
const mocha = (stats: object = {}) =>
  JSON.stringify(
    {
      stats: { passes: 1, failures: 1, ...stats },
      tests: [],
      pending: [{ fullTitle: "skipped" }],
      failures: [{ fullTitle: "s bad {", file: "/work/cell/tests/a.js", err: { message: "x is not a function", stack } }],
      passes: [{ fullTitle: "s good", err: {} }],
    },
    null,
    2,
  );

test("mocha JSON is found among noise and paths become relative", () => {
  const found = results(parseReport("mocha-json", `WARNING {\n{ not: json }\n=====\n${mocha()}\ntrailing`, { rootDir: "/work/cell" }));
  assert.deepEqual(
    found.map((r) => [r.testId, r.passed]),
    [["s good", true], ["tests/a.js :: s bad {", false]],
  );
  assert.equal(found[1]!.message, "x is not a function");
  assert.match(found[1]!.stack, /at f \(lib\/a\.js:1:2\)/);
});

test("jest JSON keeps assertion failures and suites that failed to load", () => {
  const report = {
    numTotalTests: 3,
    numFailedTests: 1,
    testResults: [
      {
        name: "/work/cell/a.test.js",
        status: "failed",
        assertionResults: [
          { fullName: "ok", status: "passed" },
          { fullName: "no", status: "failed", failureMessages: ["\u001b[31mError: boom\u001b[0m\n    at lib/a.js:1:1"] },
          { fullName: "later", status: "pending" },
        ],
      },
      { name: "/work/cell/b.test.js", status: "failed", message: "Cannot find module 'x'", assertionResults: [] },
    ],
  };
  const found = results(parseReport("jest-json", `noise ${JSON.stringify(report)}\n`, { rootDir: "/work/cell" }));
  assert.deepEqual(
    found.map((r) => [r.testId, r.passed, r.message]),
    [
      ["a.test.js :: ok", true, ""],
      ["a.test.js :: no", false, "Error: boom"],
      ["b.test.js :: (suite failed to run)", false, "Cannot find module 'x'"],
    ],
  );
});

test("tape TAP uses the test name, reads diagnostics and omits skips", () => {
  const tap = [
    "noise",
    "TAP version 13",
    "# first",
    "ok 1 works",
    "not ok 2 breaks",
    "  ---",
    "    operator: equal",
    "    message: 'x is not a function'",
    "    stack: |-",
    "      TypeError: x is not a function",
    "          at f (lib/a.js:1:2)",
    "  ...",
    "ok 3 later # SKIP",
    "",
    "1..3",
    "# tests 3",
    "# pass  2",
  ].join("\n");
  const found = results(parseReport("tap", tap));
  assert.deepEqual(found.map((r) => [r.testId, r.passed]), [["first > works", true], ["first > breaks", false]]);
  assert.equal(found[1]!.message, "x is not a function");
  assert.match(found[1]!.stack, /at f \(lib\/a\.js:1:2\)/);
});

test("nested TAP counts leaves, and a parent only when it failed by itself", () => {
  const tap = [
    "TAP version 13",
    "# Subtest: group",
    "    # Subtest: a",
    "    not ok 1 - a",
    "    1..1",
    "not ok 1 - group",
    "# Subtest: hooked",
    "    ok 1 - b",
    "    1..1",
    "not ok 2 - hooked",
    "1..2",
  ].join("\n");
  assert.deepEqual(
    results(parseReport("tap", tap)).map((r) => [r.testId, r.passed]),
    [["group > a", false], ["hooked > b", true], ["hooked", false]],
  );
});

test("a crash before or during a report is never zero failures", () => {
  const stderr = "Oops\nTypeError: x is not a function\n    at f (/work/cell/lib/a.js:1:2)";
  const early = parseReport("mocha-json", "", { stderr, exitCode: 1, rootDir: "/work/cell" });
  assert.match(crashReason(early), /no complete JSON report/);
  assert.ok(early.kind === "crash" && early.message === "TypeError: x is not a function");
  assert.ok(early.kind === "crash" && early.stack.includes("at f (lib/a.js:1:2)"));
  assert.match(crashReason(parseReport("mocha-json", mocha().slice(0, -40))), /no complete/);
  assert.match(crashReason(parseReport("jest-json", "Segmentation fault")), /no complete/);
  assert.match(crashReason(parseReport("tap", "TAP version 13\nok 1 a\n")), /no plan/);
  assert.match(crashReason(parseReport("tap", "ok 1 a\n1..2")), /plan says 2/);
  assert.match(crashReason(parseReport("tap", "ok 1 a\nBail out! no\n1..1")), /Bail out/);
  assert.match(crashReason(parseReport("tap", "1..0")), /no tests/);
});

test("inconsistent reports are crashes", () => {
  assert.match(crashReason(parseReport("mocha-json", mocha({ failures: 2 }))), /stats disagree/);
  assert.match(crashReason(parseReport("mocha-json", `${mocha()}\n${mocha()}`)), /more than one/);
  assert.match(crashReason(parseReport("tap", "ok 1 a\n1..1", { exitCode: 1 })), /exit code 1/);
});
