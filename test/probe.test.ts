import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareRun, readCounts } from "../src/adapter.ts";
import { classify, type VersionRun } from "../src/classify.ts";
import { newVersionsOf } from "../src/crew/probe.ts";
import { forkBranch, listSourceFiles } from "../src/crew/repo.ts";
import { parseReport } from "../src/reports.ts";
import { loadTargets, type Target } from "../src/targets.ts";
import { fakeBin, tempDir } from "./fakes.ts";

const target = (): Target => loadTargets(new URL("./fixtures/targets.json", import.meta.url).pathname)[0]!;
const passing: VersionRun = {
  version: "8",
  result: { kind: "report", results: [{ testId: "t", passed: true, message: "", stack: "" }] },
};
const files = ["lib/rules/match-exported.js", "lib/rules/no-index.js"];

/** Shaped like eslint 9 and 10 crashing while mocha loads a test file. */
const loadCrash = (version: string, header: string): VersionRun => {
  const output = `node_modules/eslint/lib/rule-tester.js:580\n\t\t\tthrow new TypeError(\n\t\t\t^\n\n${header}\n    at T.run (node_modules/eslint/lib/rule-tester.js:580:10)\n    at Object.<anonymous> (test/rules/match-exported.js:25:12)`;
  const result = parseReport("mocha-json", "", { stderr: output, exitCode: 1 });
  return { version, result };
};

test("a whole-run crash on function-style rules is one cause across eslint 9 and 10", () => {
  const newer = [
    loadCrash("9", "TypeError: Rule must be an object with a `create` method"),
    loadCrash("10", "AssertionError [ERR_ASSERTION]: Rule lib/rules/match-exported must be an object with a `create` method"),
  ];
  const result = classify([passing], newer, files);
  assert.ok(result.kind === "classified");
  assert.deepEqual(
    result.causes.map(({ message, frame, versions }) => [message, frame.file, versions]),
    [["Rule must be an object with a `create` method", "lib/rules/match-exported.js", ["9", "10"]]],
  );
});

test("removed ESLint options used by a test file are test tooling, by the package's source they are not", () => {
  const failing = (file: string): VersionRun => ({
    version: "10",
    result: {
      kind: "report",
      results: [{
        testId: "t",
        passed: false,
        message: "Error: Invalid Options:\n- Unknown options: useEslintrc",
        stack: `Error: Invalid Options:\n    at new ESLint (node_modules/eslint/lib/eslint.js:760:28)\n    at ${file}:46:22`,
      }],
    },
  });
  const category = (file: string) => {
    const result = classify([passing], [failing(file)], files);
    return result.kind === "classified" ? result.versions[0]!.failures[0]!.category : result.kind;
  };
  assert.equal(category("tests/autofix.spec.ts"), "test-tooling");
  assert.equal(category("lib/index.js"), "unknown");
});

test("jest's duplicate test case rejection is test tooling", () => {
  const stack = "assert(received)\nMessage:\n  detected duplicate test case\n    at f (node_modules/eslint/lib/rule-tester/rule-tester.js:970:4)";
  const results = [{ testId: "t", passed: false, message: stack.split("\n    at ")[0]!, stack }];
  const result = classify([passing], [{ version: "9", result: { kind: "report", results } }], files);
  assert.ok(result.kind === "classified" && result.versions[0]!.failures[0]!.category === "test-tooling");
});

test("a bare major already covers the registry's newest release of it", () => {
  const grid = { ...target(), baselineVersions: ["8"], newVersions: ["9", "10"] };
  assert.deepEqual(newVersionsOf(grid, "10.17.0"), ["9", "10"]);
  assert.deepEqual(newVersionsOf(grid, "11.0.0"), ["9", "10", "11.0.0"]);
});

test("without a base branch the fork's HEAD is read, and an unreadable one is an error", async (t) => {
  const dir = tempDir(t);
  const git = fakeBin(dir, "git", `exit(0, state.stdout);`, { stdout: `ref: refs/heads/trunk\tHEAD\n${"a".repeat(40)}\tHEAD\n` });
  const checkouts = { runDir: dir, config: { owner: "example-fork", gitBin: git.path } };
  const { baseBranch, ...live } = target();
  assert.equal(await forkBranch(checkouts, live), "trunk");
  assert.equal(await forkBranch(checkouts, { ...live, baseBranch: "dev" }), "dev");
  const silent = fakeBin(dir, "silent", `exit(0, "");`);
  await assert.rejects(forkBranch({ ...checkouts, config: { owner: "example-fork", gitBin: silent.path } }, live), /default branch/);
});

test("source files leave out tests, dependencies, dot folders and links", (t) => {
  const dir = tempDir(t);
  for (const file of ["lib/a.js", "test/a.js", "node_modules/x/i.js", ".rp-shim/s.cjs", "README.md"]) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), "");
  }
  symlinkSync(join(dir, "lib/a.js"), join(dir, "lib/link.js"));
  assert.deepEqual(listSourceFiles(dir), ["lib/a.js"]);
});

test("the adapter is copied fresh, old counts are deleted and odd ones are unknown", (t) => {
  const dir = tempDir(t);
  const counts = join(dir, ".rp-counts.json");
  writeFileSync(counts, "stale");
  const { env } = prepareRun(dir, "tap", ["node", "t.js"], true);
  assert.match(env.NODE_OPTIONS!, /\.rp-shim\/rule-tester-adapter\.cjs"$/);
  assert.ok("unknown" in readCounts(dir));
  for (const bad of ["no", "null", '{"eslintVersions":[],"converted":{"a":"b"},"unconverted":{}}']) {
    writeFileSync(counts, bad);
    assert.ok("unknown" in readCounts(dir), bad);
  }
  const good = { eslintVersions: ["10.0.0"], converted: { env: 1 }, unconverted: {} };
  writeFileSync(counts, JSON.stringify(good));
  assert.deepEqual(readCounts(dir), good);
});
