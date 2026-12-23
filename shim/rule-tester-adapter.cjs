/*
 * Preload that lets old-format RuleTester cases run on the target's eslint 9+:
 *
 *   NODE_OPTIONS="--require /abs/shim/rule-tester-adapter.cjs"
 *   RANGEPROOF_ADAPTER_COUNTS=/abs/counts.json   (delete the file before each run)
 *
 * Keep rule-tester-convert.cjs next to this file. Only eslint's rule-tester module is touched, by
 * appending one line to its source: through Module#_compile for Node (mocha, tape, scripts) and
 * through fs.readFileSync for jest, which compiles modules itself. Rules are never touched.
 */
"use strict";

const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");

const RULE_TESTER = /[\\/]node_modules[\\/]eslint[\\/]lib[\\/]rule-tester[\\/]rule-tester\.js$/;
const MARKER = "/* rangeproof-adapter */";
const CONVERT = require.resolve("./rule-tester-convert.cjs");

const readFileSync = fs.readFileSync;

function patched(source, filename) {
  if (typeof source !== "string" || !RULE_TESTER.test(filename) || source.includes(MARKER)) return source;
  const manifest = path.join(path.dirname(filename), "..", "..", "package.json");
  const { version } = JSON.parse(readFileSync(manifest, "utf8"));
  const major = Number.parseInt(version, 10);
  if (!(major >= 9)) return source;
  const call = `require(${JSON.stringify(CONVERT)}).adapt(module.exports, ${JSON.stringify(version)})`;
  return `${source}\n;module.exports = ${call}; ${MARKER}\n`;
}

const compile = Module.prototype._compile;
Module.prototype._compile = function (content, filename, ...rest) {
  return compile.call(this, patched(content, filename), filename, ...rest);
};

/** jest-runtime reads without an encoding, so the source arrives as a Buffer. */
function patchedRead(content, file) {
  if (typeof file !== "string" || !RULE_TESTER.test(file)) return content;
  if (!Buffer.isBuffer(content)) return patched(content, file);
  return Buffer.from(patched(content.toString("utf8"), file));
}

fs.readFileSync = function (file, ...rest) {
  return patchedRead(readFileSync.call(this, file, ...rest), file);
};
