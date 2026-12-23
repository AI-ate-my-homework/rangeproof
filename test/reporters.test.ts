// Our reporters, fed hand-made runner events and results (fixtures, not a real mocha or jest run).
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { prepareRun } from "../src/adapter.ts";
import { parseReport } from "../src/reports.ts";
import { tempDir } from "./fakes.ts";

const require = createRequire(import.meta.url);
const Mocha = require("../shim/mocha-reporter.cjs") as new (runner: object) => unknown;
const Jest = require("../shim/jest-reporter.cjs") as new () => { onRunComplete(contexts: unknown, results: object): void };

function printed(t: TestContext, run: () => void): string {
  const chunks: string[] = [];
  const write = t.mock.method(process.stdout, "write", (chunk: string) => chunks.push(chunk) > 0);
  try {
    run();
  } finally {
    write.mock.restore();
  }
  return chunks.join("");
}

/** An error that neither JSON.stringify nor String() can take as a whole. */
function circular(): Error {
  const parent: Record<string, unknown> = Object.create(null);
  parent.parent = { id: parent };
  return Object.assign(new TypeError("context.getScope is not a function"), { actual: parent, expected: parent });
}

const runner = (stats?: object) => Object.assign(new EventEmitter(), stats && { stats });
const mochaTest = (title: string) => ({ file: "/work/tests/a.js", fullTitle: () => title });

test("the mocha reporter writes strings only, whatever the error holds", (t) => {
  const events = runner({ passes: 1, failures: 2 });
  const hostile = { get message(): string { throw new Error("no"); }, stack: Object.create(null) };
  const output = printed(t, () => {
    new Mocha(events);
    events.emit("pass", mochaTest("r good"));
    events.emit("fail", mochaTest("r bad"), circular());
    events.emit("fail", mochaTest("r worse"), hostile);
    events.emit("end");
  });
  const outcome = parseReport("mocha-json", `ECMAScript Version: 2021\n${output}`, { rootDir: "/work" });
  assert.ok(outcome.kind === "report", JSON.stringify(outcome));
  assert.deepEqual(
    outcome.results.map((result) => [result.testId, result.passed, result.message]),
    [
      ["tests/a.js :: r good", true, ""],
      ["tests/a.js :: r bad", false, "context.getScope is not a function"],
      ["tests/a.js :: r worse", false, ""],
    ],
  );
  assert.match(outcome.results[1]!.stack, /^TypeError: context\.getScope/);
});

/** One passing and one failing test, then the end of the run, as the reporter prints it. */
function endedRun(t: TestContext, events: EventEmitter): string {
  return printed(t, () => {
    new Mocha(events);
    events.emit("pass", mochaTest("r good"));
    events.emit("fail", mochaTest("r bad"), new Error("boom"));
    events.emit("end");
  });
}

test("a runner without stats, as in old mocha, is counted from its events", (t) => {
  const output = endedRun(t, runner());
  assert.deepEqual(JSON.parse(output).stats, { passes: 1, failures: 1 });
  const outcome = parseReport("mocha-json", output, { rootDir: "/work", exitCode: 1 });
  assert.ok(outcome.kind === "report", JSON.stringify(outcome));
  assert.deepEqual(
    outcome.results.map((result) => [result.testId, result.passed, result.message]),
    [
      ["tests/a.js :: r good", true, ""],
      ["tests/a.js :: r bad", false, "boom"],
    ],
  );
});

test("a runner's own stats are reported, so a disagreement is still a crash", (t) => {
  const output = endedRun(t, runner({ passes: 1, failures: 2 }));
  assert.deepEqual(JSON.parse(output).stats, { passes: 1, failures: 2 });
  assert.equal(parseReport("mocha-json", output, { exitCode: 1 }).kind, "crash");
});

test("a mocha run that never ends is still a crash, with or without stats", (t) => {
  for (const events of [runner({ passes: 1, failures: 0 }), runner()]) {
    const output = printed(t, () => {
      new Mocha(events);
      events.emit("pass", mochaTest("r good"));
    });
    assert.equal(output, "");
    assert.equal(parseReport("mocha-json", output, { exitCode: 1 }).kind, "crash");
  }
});

test("the jest reporter leaves out failureDetails and keeps suites that did not load", (t) => {
  const failure = "TypeError: context.getSourceCode is not a function\n    at create (/work/lib/a.js:1:2)";
  const results = {
    numTotalTests: 2,
    numFailedTests: 1,
    testResults: [
      {
        testFilePath: "/work/a.test.js",
        numFailingTests: 1,
        failureMessage: "summary",
        testResults: [
          { fullName: "good", status: "passed", failureMessages: [] },
          { fullName: "bad", status: "failed", failureMessages: [failure], failureDetails: [circular()] },
        ],
      },
      { testFilePath: "/work/b.test.js", numFailingTests: 0, testExecError: { message: "Cannot find module 'x'" }, testResults: [] },
    ],
  };
  const output = printed(t, () => new Jest().onRunComplete(undefined, results));
  const outcome = parseReport("jest-json", output, { rootDir: "/work", exitCode: 1 });
  assert.ok(outcome.kind === "report", JSON.stringify(outcome));
  assert.deepEqual(
    outcome.results.map((result) => [result.testId, result.message]),
    [
      ["a.test.js :: good", ""],
      ["a.test.js :: bad", "TypeError: context.getSourceCode is not a function"],
      ["b.test.js :: (suite failed to run)", "Cannot find module 'x'"],
    ],
  );
});

test("the built-in JSON reporters are swapped for ours, copied into the tested folder", (t) => {
  const dir = tempDir(t);
  const mocha = prepareRun(dir, "mocha-json", ["node", "_mocha", "--reporter", "json", "tests"], false);
  const mochaReporter = mocha.command[3]!;
  assert.match(mochaReporter, /\.rp-shim\/mocha-reporter\.cjs$/);
  assert.ok(existsSync(mochaReporter));
  assert.deepEqual([mocha.command.length, mocha.command[4], mocha.env], [5, "tests", {}]);

  const jest = prepareRun(dir, "jest-json", ["node", "jest.js", "--ci", "--json", "tests"], false);
  assert.deepEqual(jest.command.slice(0, 4), ["node", "jest.js", "--ci", "tests"]);
  assert.match(jest.command[4]!, /^--reporters=.*\.rp-shim\/jest-reporter\.cjs$/);

  for (const format of ["mocha-json", "tap", "exit-code"] as const) {
    assert.deepEqual(prepareRun(dir, format, ["node", "test.js"], false).command, ["node", "test.js"]);
  }
});

test("a package's own link under the shim folder's name is removed, not written through", (t) => {
  const dir = tempDir(t);
  const elsewhere = join(dir, "elsewhere");
  const tree = join(dir, "tree");
  mkdirSync(elsewhere);
  mkdirSync(tree);
  writeFileSync(join(elsewhere, "mocha-reporter.cjs"), "theirs");
  symlinkSync(elsewhere, join(tree, ".rp-shim"));
  prepareRun(tree, "mocha-json", ["_mocha", "--reporter", "json"], false);
  assert.equal(readFileSync(join(elsewhere, "mocha-reporter.cjs"), "utf8"), "theirs");
});
