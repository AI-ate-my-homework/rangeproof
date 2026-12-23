// A stand-in for eslint 9/10's lib/rule-tester/rule-tester.js, rejecting what the real one rejects.
"use strict";

const LEGACY = ["parserOptions", "env", "globals", "ecmaFeatures", "extends", "root"];
let shared = {};

function assertFlat(config) {
  for (const key of Object.keys(config)) {
    if (LEGACY.includes(key) || (key === "parser" && typeof config[key] === "string")) {
      throw new Error(`Key "${key}": This appears to be in eslintrc format rather than flat config format.`);
    }
  }
}

class RuleTester {
  static setDefaultConfig(config) {
    assertFlat(config);
    shared = config;
  }

  static resetDefaultConfig() {
    shared = {};
  }

  constructor(config = {}) {
    assertFlat(config);
    this.config = config;
  }

  run(name, rule, tests) {
    if (typeof rule !== "object" || typeof rule.create !== "function") {
      throw new TypeError("Rule must be an object with a `create` method");
    }
    for (const item of tests.valid) this.check(rule, typeof item === "string" ? { code: item } : item, []);
    for (const item of tests.invalid) this.check(rule, item, item.errors);
    globalThis.ran.push({ name, shared, config: this.config, tests });
  }

  check(rule, item, errors) {
    const { code, output, options, filename, languageOptions, only, ...rest } = item;
    const expected = rest.errors;
    delete rest.errors;
    assertFlat(rest);
    if (expected === undefined && output !== undefined) throw new Error("Valid test case must not have 'output'");
    if (typeof output === "string" && output === code) throw new Error("Test property 'output' matches 'code'");
    const reports = [];
    // Like eslint 9+: no getSourceCode() and friends on the context.
    const listeners = rule.create({ sourceCode: { getText: () => code }, report: (report) => reports.push(report) });
    listeners.Program?.({ type: "Program" });
    if (reports.length !== errors.length) throw new Error(`Should have ${errors.length} errors but had ${reports.length}`);
  }
}

module.exports = RuleTester;
