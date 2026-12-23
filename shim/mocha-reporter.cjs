/*
 * Mocha reporter for the tested copy: only title, file, status, message and stack of each test.
 * The built-in json reporter serialises whole error objects, which third-party errors can break.
 * Nothing is written unless the run ends, so a crash leaves no report.
 */
"use strict";

/** A value of a third-party error as a string; a throwing getter or toString gives "". */
function field(error, name) {
  try {
    return String(error?.[name] ?? "");
  } catch {
    return "";
  }
}

module.exports = function RangeProofReporter(runner) {
  const passes = [];
  const failures = [];
  const entry = (test) => ({ fullTitle: test.fullTitle(), file: test.file });
  runner.on("pass", (test) => passes.push(entry(test)));
  runner.on("fail", (test, error) =>
    failures.push({ ...entry(test), err: { message: field(error, "message"), stack: field(error, "stack") } }),
  );
  runner.once("end", () => {
    // Mocha's own counts, so the parser can still see a disagreement. Old mocha (3.2.0, say) sets
    // runner.stats only for reporters built on its Base; there we count the events seen here.
    const counted = runner.stats ?? { passes: passes.length, failures: failures.length };
    const stats = { passes: counted.passes, failures: counted.failures };
    process.stdout.write(`\n${JSON.stringify({ stats, passes, failures })}\n`);
  });
};
