import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { isPackageSpec, loadTargets, packagesFor, parseTargets, parseTestRun, pinsFor, type Target } from "../src/targets.ts";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const fixture = () => loadTargets(path("./fixtures/targets.json"))[0]!;

test("the fixture and the real list are valid", () => {
  assert.equal(fixture().name, "placeholder-target");
  const real = loadTargets(path("../targets.json"));
  assert.deepEqual(
    real.map(({ name, baseBranch, baselineVersions, reportFormat }) => [name, baseBranch, baselineVersions.join(), reportFormat]),
    [
      ["eslint-plugin-header", "main", "8", "mocha-json"],
      ["eslint-plugin-filenames", "master", "8", "mocha-json"],
      ["eslint-plugin-redux-saga", "master", "8", "mocha-json"],
      ["eslint-plugin-typescript-sort-keys", "master", "8", "jest-json"],
      ["eslint-plugin-ssr-friendly", "main", "9", "exit-code"],
      ["eslint-plugin-es", "master", "8", "mocha-json"],
      ["eslint-plugin-react-redux", "master", "8", "mocha-json"],
      ["eslint-plugin-inclusive-language", "primary", "8", "jest-json"],
      ["eslint-plugin-write-good-comments", "main", "8", "mocha-json"],
      ["eslint-plugin-cucumber", "master", "8", "mocha-json"],
    ],
  );
  for (const target of real) {
    assert.equal(target.forkRepo, `AI-ate-my-homework/${target.name}`);
    assert.equal(target.sonarProjectKey, `AI-ate-my-homework_${target.name}`);
    assert.equal(target.adapter, "rule-tester");
    assert.equal(target.commit, undefined);
  }
});

test("every invalid field is reported", () => {
  const bad: Record<keyof Target, unknown> = {
    name: "../x",
    upstreamRepo: "https://github.com/a/b",
    forkRepo: "nope",
    baseBranch: "-x",
    commit: "abc123",
    peerName: "@omega/core",
    baselineVersions: [],
    newVersions: ["latest"],
    installArgs: ["--ignore-scripts=false"],
    extraPackages: ["git+https://example.invalid/x"],
    versionPackages: { latest: ["typescript@5.9"] },
    testCommand: "npm test",
    reportFormat: "junit",
    timeoutMs: 0,
    sonarProjectKey: "has space",
    adapter: "jest",
  };
  for (const [field, value] of Object.entries(bad)) {
    assert.throws(() => parseTargets([{ ...fixture(), [field]: value }]), new RegExp(`${field} must be`), field);
  }
});

test("missing, unknown, duplicate and conflicting entries are rejected", () => {
  const { forkRepo, ...partial } = fixture();
  assert.throws(() => parseTargets([partial]), /forkRepo must be/);
  const { commit, baseBranch, ...live } = fixture();
  assert.equal(parseTargets([live]).length, 1);
  assert.throws(() => parseTargets([{ ...fixture(), extra: 1 }]), /unknown field extra/);
  assert.throws(() => parseTargets([fixture(), fixture()]), /duplicate name/);
  assert.throws(() => parseTargets([{ ...fixture(), forkRepo: fixture().upstreamRepo }]), /must differ/);
  assert.throws(() => parseTargets([{ ...fixture(), newVersions: ["9"] }]), /must not repeat/);
  assert.throws(() => parseTargets({}), /must be an array/);
  assert.throws(() => parseTargets([null]), /must be an object/);
});

test("the adapter and exit-code format are accepted", () => {
  assert.equal(parseTargets([{ ...fixture(), adapter: "rule-tester", reportFormat: "exit-code" }]).length, 1);
});

test("an exit-code script is one test that keeps its error and stack", () => {
  const stderr = "/work/t/lib/a.js:3\n  throw new TypeError('x');\n  ^\n\nTypeError: x is not a function\n    at f (/work/t/lib/a.js:3:9)";
  const failed = parseTestRun("exit-code", "", { stderr, exitCode: 1, rootDir: "/work/t" });
  assert.deepEqual(failed, {
    kind: "report",
    results: [
      { testId: "test script", passed: false, message: "TypeError: x is not a function", stack: "TypeError: x is not a function\n    at f (lib/a.js:3:9)" },
    ],
  });
  const passed = parseTestRun("exit-code", "ok", { exitCode: 0 });
  assert.ok(passed.kind === "report" && passed.results[0]!.passed);
  assert.equal(parseTestRun("exit-code", "ok").kind, "crash");
});

test("version pins apply to their major only, and replace a package of the same name", () => {
  const [pinned] = parseTargets([{
    ...fixture(),
    extraPackages: ["@babel/core@7", "typescript@4"],
    versionPackages: { "9+": ["typescript@5.9", "jest@29"], "10": ["jest@30"] },
  }]);
  assert.deepEqual(packagesFor(pinned!, "8"), ["@babel/core@7", "typescript@4"]);
  assert.deepEqual(pinsFor(pinned!, "8"), []);
  assert.deepEqual(packagesFor(pinned!, "^9.1.0"), ["@babel/core@7", "typescript@5.9", "jest@29"]);
  assert.deepEqual(pinsFor(pinned!, "10"), ["typescript@5.9", "jest@30"]);
  assert.deepEqual(pinsFor(pinned!, "11.0.0"), ["typescript@5.9", "jest@29"]);
});

test("version pins must be registry specs under a major", () => {
  for (const versionPackages of [[], { "9": [] }, { "9": ["typescript"] }, { "9": ["@omega/x@1"] }, { ">=9": ["a@1"] }]) {
    assert.throws(() => parseTargets([{ ...fixture(), versionPackages }]), /versionPackages must be/);
  }
});

test("package specs are registry name@version only", () => {
  for (const spec of ["eslint@10", "@babel/core@^7.1.0", "typescript@5.6.3"]) assert.ok(isPackageSpec(spec), spec);
  for (const spec of ["eslint", "--force@1", "@omega/x@1.0.0", "a@file:../x", "x@npm:y@1"]) {
    assert.ok(!isPackageSpec(spec), spec);
  }
});
