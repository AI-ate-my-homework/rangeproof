import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { isPackageSpec, loadTargets, parseTargets, type Target } from "../src/targets.ts";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const fixture = () => loadTargets(path("./fixtures/targets.json"))[0]!;

test("the fixture is valid and the real list starts empty", () => {
  assert.equal(fixture().name, "placeholder-target");
  assert.deepEqual(loadTargets(path("../targets.json")), []);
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
    testCommand: "npm test",
    reportFormat: "junit",
    timeoutMs: 0,
    sonarProjectKey: "has space",
  };
  for (const [field, value] of Object.entries(bad)) {
    assert.throws(() => parseTargets([{ ...fixture(), [field]: value }]), new RegExp(`${field} must be`), field);
  }
});

test("missing, unknown, duplicate and conflicting entries are rejected", () => {
  const { commit, ...partial } = fixture();
  assert.throws(() => parseTargets([partial]), /commit must be/);
  assert.throws(() => parseTargets([{ ...fixture(), extra: 1 }]), /unknown field extra/);
  assert.throws(() => parseTargets([fixture(), fixture()]), /duplicate name/);
  assert.throws(() => parseTargets([{ ...fixture(), forkRepo: fixture().upstreamRepo }]), /must differ/);
  assert.throws(() => parseTargets([{ ...fixture(), newVersions: ["9"] }]), /must not repeat/);
  assert.throws(() => parseTargets({}), /must be an array/);
  assert.throws(() => parseTargets([null]), /must be an object/);
});

test("package specs are registry name@version only", () => {
  for (const spec of ["eslint@10", "@babel/core@^7.1.0", "typescript@5.6.3"]) assert.ok(isPackageSpec(spec), spec);
  for (const spec of ["eslint", "--force@1", "@omega/x@1.0.0", "a@file:../x", "x@npm:y@1"]) {
    assert.ok(!isPackageSpec(spec), spec);
  }
});
