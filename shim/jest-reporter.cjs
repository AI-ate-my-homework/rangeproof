/*
 * Jest reporter for the tested copy: only title, status and messages of each test and suite.
 * `jest --json` also serialises failureDetails, which can hold circular error objects.
 * Nothing is written unless the run completes, so a crash leaves no report.
 */
"use strict";

const assertion = (test) => ({
  fullName: test.fullName,
  status: test.status,
  // Each message is the error with its stack, already a string.
  failureMessages: (test.failureMessages ?? []).map(String),
});

function suite(result) {
  const broken = result.testExecError;
  return {
    name: result.testFilePath,
    status: broken || result.numFailingTests > 0 ? "failed" : "passed",
    message: String(result.failureMessage || broken?.message || ""),
    assertionResults: result.testResults.map(assertion),
  };
}

module.exports = class RangeProofReporter {
  onRunComplete(_contexts, results) {
    const report = {
      numTotalTests: results.numTotalTests,
      numFailedTests: results.numFailedTests,
      testResults: results.testResults.map(suite),
    };
    process.stdout.write(`\n${JSON.stringify(report)}\n`);
  }
};
