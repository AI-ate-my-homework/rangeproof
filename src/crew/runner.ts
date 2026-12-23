// Runner: installs and tests each version in the sandbox, and reruns failures once to drop flaky ones.
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { type AdapterReading, prepareRun, readCounts } from "../adapter.ts";
import { type RunResult, tally, type VersionRun } from "../classify.ts";
import type { TestResult } from "../reports.ts";
import { runInstall, runTest, type SandboxResult } from "../sandbox.ts";
import { packagesFor, parseTestRun, pinsFor, type Target } from "../targets.ts";
import { copyTree } from "./repo.ts";

/** A failure counts only as often as it failed both times; the rest were flaky. */
export function dropFlaky(first: TestResult[], second: TestResult[]): { results: TestResult[]; flaky: string[] } {
  const again = tally(second);
  const left = new Map([...again].map(([testId, count]) => [testId, count.failed]));
  const flaky: string[] = [];
  const results = first.map((test) => {
    if (test.passed) return test;
    const failures = left.get(test.testId) ?? 0;
    left.set(test.testId, failures - 1);
    // Excused only by a pass in the rerun; a test that vanished there stays failed.
    if (failures > 0 || !again.get(test.testId)?.passed) return test;
    flaky.push(test.testId);
    return { ...test, passed: true, message: "", stack: "" };
  });
  return { results, flaky };
}

const tail = (path: string): string => readFileSync(path, "utf8").trim().slice(-2000);

/** A sandbox that could not run says nothing about the package, so it is an error, not a result. */
function ran(result: SandboxResult): Exclude<SandboxResult, { kind: "sandbox-error" }> {
  if (result.kind === "sandbox-error") throw new Error(`sandbox error: ${result.message}`);
  return result;
}

interface TestRun {
  result: RunResult;
  adapter?: AdapterReading;
}

/** The adapter only patches eslint 9 and newer, so older runs have nothing to disclose. */
const adapted = (target: Target, version: string): boolean =>
  target.adapter !== undefined && Number(/\d+/.exec(version)?.[0]) >= 9;

async function testOnce(target: Target, tree: string, out: string, useAdapter: boolean): Promise<TestRun> {
  const files = { targetDir: tree, timeoutMs: target.timeoutMs, stdoutFile: `${out}.stdout`, stderrFile: `${out}.stderr` };
  const prepared = prepareRun(tree, target.reportFormat, target.testCommand, useAdapter);
  const result = ran(await runTest({ ...files, ...prepared }));
  const counts = useAdapter ? { adapter: readCounts(tree) } : {};
  if (result.kind === "timeout") return { result: { kind: "crash", reason: "timeout", message: "tests timed out", stack: "" }, ...counts };
  const report = parseTestRun(target.reportFormat, readFileSync(files.stdoutFile, "utf8"), {
    stderr: readFileSync(files.stderrFile, "utf8"),
    exitCode: result.exitCode,
    rootDir: realpathSync(tree),
  });
  return { result: report, ...counts };
}

const failed = (result: RunResult): boolean => result.kind !== "report" || result.results.some((test) => !test.passed);

export async function install(target: Target, tree: string, out: string, version: string): Promise<RunResult | undefined> {
  const files = { targetDir: tree, timeoutMs: target.timeoutMs, stdoutFile: `${out}.stdout`, stderrFile: `${out}.stderr` };
  const packages = [`${target.peerName}@${version}`, ...packagesFor(target, version)];
  const result = ran(await runInstall({ ...files, installArgs: target.installArgs, packages }));
  if (result.kind === "timeout") return { kind: "install-failure", message: "npm install timed out" };
  if (result.exitCode !== 0) return { kind: "install-failure", message: tail(files.stderrFile) };
  return undefined;
}

/** One test run of an installed tree, through the adapter where this peer version needs it. */
export const testInstalled = (target: Target, tree: string, out: string, version: string): Promise<TestRun> =>
  testOnce(target, tree, out, adapted(target, version));

async function runVersion(target: Target, source: string, dir: string, version: string) {
  mkdirSync(dir, { recursive: true });
  const tree = join(dir, "tree");
  copyTree(source, tree);
  const broken = await install(target, tree, join(dir, "install"), version);
  if (broken) return { result: broken, flaky: [] };
  const useAdapter = adapted(target, version);
  const first = await testOnce(target, tree, join(dir, "test"), useAdapter);
  if (!failed(first.result)) return { ...first, flaky: [] };
  const second = await testOnce(target, tree, join(dir, "rerun"), useAdapter);
  // A crash that does not repeat was flaky; a report that turns into a crash proves nothing. Either way: the rerun.
  if (first.result.kind !== "report" || second.result.kind !== "report") return { ...second, flaky: [] };
  const { results, flaky } = dropFlaky(first.result.results, second.result.results);
  return { ...second, result: { kind: "report" as const, results }, flaky };
}

export async function runGrid(target: Target, source: string, workDir: string, versions: string[]) {
  const runs: VersionRun[] = [];
  const flaky: string[] = [];
  for (const [index, version] of versions.entries()) {
    const { flaky: dropped, ...outcome } = await runVersion(target, source, join(workDir, String(index)), version);
    const pins = pinsFor(target, version);
    runs.push({ version, ...outcome, ...(pins.length > 0 ? { pins } : {}) });
    flaky.push(...dropped.map((testId) => `${version}: ${testId}`));
  }
  return { runs, flaky };
}

/** "9: 12 passed, 0 failed", for logs and the report. */
export function describeRun({ version, result }: VersionRun): string {
  if (result.kind !== "report") return `${version}: ${result.kind}`;
  const passed = result.results.filter((test) => test.passed).length;
  return `${version}: ${passed} passed, ${result.results.length - passed} failed`;
}
