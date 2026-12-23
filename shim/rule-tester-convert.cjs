/*
 * Rewrites eslintrc-style RuleTester DATA into flat-config form; see rule-tester-adapter.cjs.
 * It never touches the rule, its meta or its context, and catches no error from the package or
 * eslint. What cannot be converted faithfully stays as it is, so eslint rejects it visibly.
 */
"use strict";

const fs = require("node:fs");

/** Environments whose globals come from the target's `globals` package. */
const GLOBAL_ENVS = ["node", "browser", "commonjs", "worker", "serviceworker", "amd", "mocha", "jest", "jasmine", "jquery"];
const RETURN_ENVS = ["node", "commonjs"];
/** eslintrc keys with no faithful flat equivalent. */
const UNSUPPORTED = ["extends", "overrides", "root", "noInlineConfig", "reportUnusedDisableDirectives"];

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

const newCounts = () => ({ eslintVersions: [], converted: {}, unconverted: {} });

function count(bucket, key) {
  bucket[key] = (bucket[key] ?? 0) + 1;
}

/** Merges language options; `over` wins. Only the nested option maps are merged deeply. */
function merge(under, over) {
  const out = { ...under };
  for (const [key, value] of Object.entries(over)) {
    const nested = ["globals", "parserOptions", "ecmaFeatures"].includes(key);
    out[key] = nested && isObject(out[key]) && isObject(value) ? merge(out[key], value) : value;
  }
  return out;
}

/** A module of the target, or undefined when it cannot be resolved. Load errors propagate. */
function loadFromTarget(name) {
  let resolved;
  try {
    resolved = require.resolve(name, { paths: [process.cwd()] });
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    return undefined;
  }
  return require(resolved);
}

/** Language options equal to one enabled env, or undefined if there is no faithful equivalent. */
function envOptions(name) {
  const es = /^es(6|20\d\d)$/.exec(name);
  if (es) return { ecmaVersion: Number(es[1]) };
  if (!GLOBAL_ENVS.includes(name)) return undefined;
  const globals = loadFromTarget("globals")?.[name];
  if (!globals) return undefined;
  const options = { globals };
  return RETURN_ENVS.includes(name) ? { ...options, parserOptions: { ecmaFeatures: { globalReturn: true } } } : options;
}

function fromEnv(env) {
  if (!isObject(env)) return undefined;
  let language = {};
  for (const [name, enabled] of Object.entries(env)) {
    if (!enabled) continue;
    const options = envOptions(name);
    if (!options) return undefined;
    const ecmaVersion = Math.max(language.ecmaVersion ?? 0, options.ecmaVersion ?? 0);
    language = merge(language, options);
    if (ecmaVersion) language.ecmaVersion = ecmaVersion;
  }
  return language;
}

function fromEcmaFeatures(features) {
  if (!isObject(features)) return undefined;
  const { modules, ...rest } = features;
  const language = modules ? { sourceType: "module" } : {};
  return Object.keys(rest).length > 0 ? { ...language, parserOptions: { ecmaFeatures: rest } } : language;
}

function fromParserOptions(options) {
  if (!isObject(options)) return undefined;
  const { ecmaVersion, sourceType, ecmaFeatures, ...rest } = options;
  let language = ecmaFeatures === undefined ? {} : fromEcmaFeatures(ecmaFeatures);
  if (!language) return undefined;
  if (Object.keys(rest).length > 0) language = merge(language, { parserOptions: rest });
  if (ecmaVersion !== undefined) language.ecmaVersion = ecmaVersion;
  if (sourceType !== undefined) language.sourceType = sourceType;
  return language;
}

function fromParser(name) {
  if (typeof name !== "string") return undefined;
  const parser = loadFromTarget(name);
  return parser?.parse || parser?.parseForESLint ? { parser } : undefined;
}

const fromGlobals = (globals) => (isObject(globals) ? { globals } : undefined);

/** Lowest precedence first. */
const MOVES = [
  ["env", fromEnv],
  ["ecmaFeatures", fromEcmaFeatures],
  ["parserOptions", fromParserOptions],
  ["parser", fromParser],
  ["globals", fromGlobals],
];

function countUnsupported(config, counts) {
  for (const key of UNSUPPORTED) {
    if (Object.hasOwn(config, key)) count(counts.unconverted, key);
  }
  if (Array.isArray(config.plugins)) count(counts.unconverted, "plugins");
}

/**
 * Converts the eslintrc keys of a tester config or test case. With `script`, converted data that
 * names no sourceType gets eslintrc's default, "script" (flat config would assume "module").
 */
function convertConfig(config, counts, script) {
  if (!isObject(config)) return config;
  countUnsupported(config, counts);
  const out = { ...config };
  let language = {};
  let moved = false;
  for (const [key, convert] of MOVES) {
    if (!Object.hasOwn(config, key)) continue;
    const options = convert(config[key]);
    if (!options) {
      count(counts.unconverted, key);
      continue;
    }
    delete out[key];
    language = merge(language, options);
    moved = true;
    count(counts.converted, key);
  }
  if (!moved) return config;
  language = merge(language, config.languageOptions ?? {});
  if (script && typeof language.sourceType === "undefined") {
    language.sourceType = "script";
    count(counts.converted, "sourceTypeScript");
  }
  if (Object.keys(language).length > 0) out.languageOptions = language;
  return out;
}

function dropType(error, counts) {
  if (!isObject(error) || !Object.hasOwn(error, "type")) return error;
  const { type, ...rest } = error;
  // Without a message or messageId nothing would be left to assert.
  if (rest.message === undefined && rest.messageId === undefined) {
    count(counts.unconverted, "errorType");
    return error;
  }
  count(counts.converted, "errorType");
  return rest;
}

function convertValid(item, context) {
  const out = convertConfig(item, context.counts, context.script);
  if (!isObject(out) || !Object.hasOwn(out, "output")) return out;
  // eslintrc RuleTester never read it, so no assertion is lost.
  const { output, ...rest } = out;
  count(context.counts.converted, "validOutput");
  return rest;
}

function convertInvalid(item, context) {
  let out = convertConfig(item, context.counts, context.script);
  if (!isObject(out)) return out;
  // ESLint 10 rejects errors[].type; ESLint 9 still asserts it, so it stays there.
  if (context.major >= 10 && Array.isArray(out.errors)) {
    const errors = out.errors.map((error) => dropType(error, context.counts));
    if (errors.some((error, i) => error !== out.errors[i])) out = { ...out, errors };
  }
  if (typeof out.output === "string" && out.output === out.code) {
    // `null` makes the same assertion: the rule must not change the code.
    count(context.counts.converted, "unchangedOutput");
    out = { ...out, output: null };
  }
  return out;
}

function convertTests(tests, context) {
  if (!isObject(tests)) return tests;
  const out = { ...tests };
  if (Array.isArray(tests.valid)) out.valid = tests.valid.map((item) => convertValid(item, context));
  if (Array.isArray(tests.invalid)) out.invalid = tests.invalid.map((item) => convertInvalid(item, context));
  return out;
}

/** Jest workers and chained test commands share one counts file. */
function withLock(file, action) {
  const lock = `${file}.lock`;
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      fs.closeSync(fs.openSync(lock, "wx"));
      break;
    } catch (error) {
      if (error.code !== "EEXIST" || Date.now() > deadline) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
  try {
    action();
  } finally {
    fs.unlinkSync(lock);
  }
}

function addCounts(total, delta) {
  total.eslintVersions = [...new Set([...total.eslintVersions, ...delta.eslintVersions])];
  for (const bucket of ["converted", "unconverted"]) {
    for (const [key, value] of Object.entries(delta[bucket])) total[bucket][key] = (total[bucket][key] ?? 0) + value;
  }
}

function record(delta) {
  const file = process.env.RANGEPROOF_ADAPTER_COUNTS;
  if (!file) return;
  withLock(file, () => {
    const total = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : newCounts();
    addCounts(total, delta);
    fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(total, null, 2)}\n`);
    fs.renameSync(`${file}.tmp`, file);
  });
}

function recorded(action) {
  const counts = newCounts();
  const result = action(counts);
  record(counts);
  return result;
}

/** A RuleTester that converts its data; `version` is the eslint it belongs to (9 or newer). */
function adapt(RuleTester, version) {
  const major = Number.parseInt(version, 10);
  record({ ...newCounts(), eslintVersions: [version] });
  // The shared default config as converted, to know what a tester inherits.
  let defaults = {};
  return class AdaptedRuleTester extends RuleTester {
    static setDefaultConfig(config) {
      defaults = recorded((counts) => convertConfig(config, counts, false));
      return super.setDefaultConfig(defaults);
    }

    static resetDefaultConfig() {
      defaults = {};
      return super.resetDefaultConfig();
    }

    constructor(config) {
      const converted = recorded((counts) => {
        const inherited = defaults?.languageOptions;
        return convertConfig(config, counts, inherited?.sourceType === undefined);
      });
      super(converted);
      const own = converted?.languageOptions ?? defaults?.languageOptions;
      // Test cases only need the eslintrc default when nothing above them is flat or converted.
      this.rangeproofScript = own === undefined;
    }

    run(name, rule, tests) {
      const converted = recorded((counts) => convertTests(tests, { counts, major, script: this.rangeproofScript }));
      return super.run(name, rule, converted);
    }
  };
}

module.exports = { adapt };
