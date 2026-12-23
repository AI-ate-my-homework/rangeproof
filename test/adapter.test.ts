import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { prepareRun } from "../src/adapter.ts";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const ADAPTER = path("../shim/rule-tester-adapter.cjs");

/** Runs `script` as a test file of a package whose eslint is the fake at `version`. */
function runTarget(t: TestContext, version: string, script: string) {
  const dir = mkdtempSync(join(tmpdir(), "adapter-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = {
    "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version, main: "lib/api.js" }),
    "node_modules/eslint/lib/api.js": `exports.RuleTester = require("./rule-tester/rule-tester");`,
    "node_modules/globals/index.js": "exports.node = { process: false };",
    "node_modules/my-parser/index.js": "exports.parse = () => {};",
    "test.js": `globalThis.ran = [];\nconst { RuleTester } = require("eslint");\n${script}\nconsole.log(JSON.stringify(ran));`,
  };
  mkdirSync(join(dir, "node_modules/eslint/lib/rule-tester"), { recursive: true });
  mkdirSync(join(dir, "node_modules/globals"));
  mkdirSync(join(dir, "node_modules/my-parser"));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  copyFileSync(path("./fixtures/adapter/rule-tester.cjs"), join(dir, "node_modules/eslint/lib/rule-tester/rule-tester.js"));
  const counts = join(dir, "counts.json");
  const child = spawnSync(process.execPath, ["test.js"], {
    cwd: dir,
    encoding: "utf8",
    env: { PATH: process.env.PATH, NODE_OPTIONS: `--require "${ADAPTER}"`, RANGEPROOF_ADAPTER_COUNTS: counts },
  });
  return {
    status: child.status,
    stderr: child.stderr,
    ran: child.status === 0 ? JSON.parse(child.stdout) : [],
    counts: existsSync(counts) ? JSON.parse(readFileSync(counts, "utf8")) : undefined,
  };
}

const RULE = `const rule = { create: (context) => ({ Program: (node) => context.report({ node, message: "m" }) }) };
const quiet = { create: () => ({}) };`;

const OLD_FORMAT = `${RULE}
RuleTester.setDefaultConfig({ parserOptions: { ecmaVersion: 2018 } });
const tester = new RuleTester({ parser: "my-parser", env: { es6: true, node: true } });
tester.run("quiet", quiet, {
  valid: ["a", { code: "b", output: "b", parserOptions: { sourceType: "module", ecmaFeatures: { jsx: true } } }],
  invalid: [],
});
tester.run("loud", rule, {
  valid: [],
  invalid: [{ code: "c", output: "c", globals: { x: true }, errors: [{ message: "m", type: "Program" }] }],
});`;

test("old-format data converts and every change is counted", (t) => {
  const { status, stderr, ran, counts } = runTarget(t, "10.1.0", OLD_FORMAT);
  assert.equal(status, 0, stderr);
  const [quiet, loud] = ran;
  assert.deepEqual(quiet.shared, { languageOptions: { ecmaVersion: 2018 } });
  assert.deepEqual(quiet.config.languageOptions, {
    ecmaVersion: 6,
    globals: { process: false },
    parserOptions: { ecmaFeatures: { globalReturn: true } },
    parser: {},
    sourceType: "script",
  });
  assert.deepEqual(quiet.tests.valid, [
    "a",
    { code: "b", languageOptions: { sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } } },
  ]);
  assert.deepEqual(loud.tests.invalid, [
    { code: "c", output: null, errors: [{ message: "m" }], languageOptions: { globals: { x: true } } },
  ]);
  assert.deepEqual(counts, {
    eslintVersions: ["10.1.0"],
    converted: {
      parserOptions: 2,
      env: 1,
      parser: 1,
      sourceTypeScript: 1,
      validOutput: 1,
      globals: 1,
      errorType: 1,
      unchangedOutput: 1,
    },
    unconverted: {},
  });
});

test("eslint 9 keeps the errors[].type assertion; flat data is left alone", (t) => {
  const { status, stderr, ran, counts } = runTarget(
    t,
    "9.0.0",
    `${RULE}
new RuleTester({ languageOptions: { ecmaVersion: 6 } }).run("loud", rule, {
  valid: [],
  invalid: [{ code: "c", errors: [{ message: "m", type: "Program" }] }],
});`,
  );
  assert.equal(status, 0, stderr);
  assert.deepEqual(ran[0].config, { languageOptions: { ecmaVersion: 6 } });
  assert.deepEqual(ran[0].tests.invalid[0].errors, [{ message: "m", type: "Program" }]);
  assert.deepEqual(counts.converted, {});
});

test("for jest, which compiles modules itself, the copy's rule-tester gets the adapter line once", (t) => {
  for (const [version, lines] of [["10.0.0", 1], ["8.57.1", 0]] as const) {
    const tree = mkdtempSync(join(tmpdir(), "adapter-jest-"));
    t.after(() => rmSync(tree, { recursive: true, force: true }));
    const tester = join(tree, "node_modules/eslint/lib/rule-tester/rule-tester.js");
    mkdirSync(join(tree, "node_modules/eslint/lib/rule-tester"), { recursive: true });
    writeFileSync(join(tree, "node_modules/eslint/package.json"), JSON.stringify({ version }));
    writeFileSync(tester, "module.exports = class {};");
    prepareRun(tree, "jest-json", ["jest", "--json"], true);
    prepareRun(tree, "jest-json", ["jest", "--json"], true);
    assert.equal(readFileSync(tester, "utf8").split("rangeproof-adapter").length - 1, lines, version);
  }
});

test("eslint 8 is never patched", (t) => {
  const { status, stderr, counts } = runTarget(t, "8.57.1", `new RuleTester({ parserOptions: {} });`);
  assert.notEqual(status, 0);
  assert.match(stderr, /eslintrc format/);
  assert.equal(counts, undefined);
});

const legacyRun = (rule: string) => `new RuleTester({ parserOptions: { ecmaVersion: 6 } }).run("r", ${rule}, { valid: ["a"], invalid: [] });`;

test("a rule calling context.getSourceCode still fails", (t) => {
  const { status, stderr } = runTarget(t, "10.0.0", legacyRun("{ create: (context) => (context.getSourceCode(), {}) }"));
  assert.notEqual(status, 0);
  assert.match(stderr, /context\.getSourceCode is not a function/);
});

test("a function-style rule still fails", (t) => {
  const { status, stderr } = runTarget(t, "10.0.0", legacyRun("(context) => ({})"));
  assert.notEqual(status, 0);
  assert.match(stderr, /Rule must be an object with a `create` method/);
});

test("what cannot be converted stays, is counted and is still rejected", (t) => {
  for (const [key, config] of [
    ["env", `{ env: { "plugin/custom": true } }`],
    ["parser", `{ parser: "no-such-parser" }`],
    ["extends", `{ extends: "eslint:recommended" }`],
  ]) {
    const { status, stderr, counts } = runTarget(t, "10.0.0", `new RuleTester(${config});`);
    assert.notEqual(status, 0, key);
    assert.match(stderr, /eslintrc format/, key);
    assert.deepEqual(counts.unconverted, { [key!]: 1 }, key);
  }
});
