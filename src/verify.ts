import { isDeepStrictEqual } from "node:util";
import { ADAPTER_FOLDER, COUNTS_FILE } from "./adapter.ts";
import { apiOf, type Cause, isTestPath, type RunResult, sourceFrame, tally, type VersionRun } from "./classify.ts";
import type { TestResult } from "./reports.ts";

/** One file of the fix's diff, with its contents on both sides (null: the file does not exist there). */
export interface FileChange {
  path: string;
  /** Previous path of a renamed file. */
  oldPath?: string;
  before: string | null;
  after: string | null;
}

export interface FixEvidence {
  cause: Cause;
  /** Every version (baseline and new), before and after the fix. */
  before: VersionRun[];
  after: VersionRun[];
  changes: FileChange[];
  /** The supported versions, which must pass fully after a crash fix. */
  baselineVersions: string[];
}

export type Verdict = { accepted: true } | { accepted: false; reasons: string[] };

const LOCKFILES = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
  "deno.lock",
]);

const fileName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** The peer declarations of a package.json; undefined if it cannot be read. */
function peers(content: string | null): unknown[] | undefined {
  if (content === null) return [undefined, undefined];
  try {
    const manifest = JSON.parse(content) as Record<string, unknown>;
    return [manifest.peerDependencies, manifest.peerDependenciesMeta];
  } catch {
    return undefined;
  }
}

function manifestReason({ path, before, after }: FileChange): string[] {
  const was = peers(before);
  const is = peers(after);
  if (!was || !is) return [`cannot read ${path} to check its peer range`];
  return isDeepStrictEqual(was, is) ? [] : [`diff changes the peer range in ${path}`];
}

function changeReasons(change: FileChange): string[] {
  const paths = [change.path, change.oldPath].filter((path) => path !== undefined);
  const reasons = [
    ...paths.filter(isTestPath).map((path) => `diff touches test file ${path}`),
    ...paths.filter((path) => LOCKFILES.has(fileName(path))).map((path) => `diff touches lockfile ${path}`),
  ];
  if (paths.some((path) => path.split("/").includes(ADAPTER_FOLDER) || fileName(path).startsWith(COUNTS_FILE))) {
    reasons.push(`diff contains the test adapter: ${change.path}`);
  }
  if (paths.some((path) => fileName(path) === "package.json")) reasons.push(...manifestReason(change));
  return reasons;
}

/**
 * Failures of the targeted API at any of its places; line numbers are ignored because the fix moves
 * lines. A test that now fails on something else was failing already, and is left to a follow-up job.
 */
function remaining(cause: Cause, results: TestResult[]): number {
  const tests = new Set(cause.testIds);
  const files = new Set(cause.sites.map((site) => site.file));
  return results.filter(
    (test) =>
      !test.passed &&
      apiOf(test.message) === cause.api &&
      (tests.has(test.testId) || files.has(sourceFrame(test.stack)?.file ?? "")),
  ).length;
}

function comparisonReasons(version: string, before: TestResult[], after: TestResult[]): string[] {
  const reasons: string[] = [];
  if (after.length < before.length) {
    reasons.push(`${version}: test count shrank from ${before.length} to ${after.length}`);
  }
  const now = tally(after);
  for (const [testId, was] of tally(before)) {
    if (was.passed === 0) continue;
    const is = now.get(testId) ?? { passed: 0, failed: 0 };
    if (is.failed > was.failed) reasons.push(`${version}: passed before, now fails: ${testId}`);
    else if (is.passed < was.passed) reasons.push(`${version}: passed before, no longer passes or is missing: ${testId}`);
  }
  return reasons;
}

/** The targeted cause took down the whole run, so there is no per-test report to compare with. */
const crashedOf = (cause: Cause, result: RunResult): boolean =>
  result.kind === "crash" && apiOf(result.message) === cause.api;

/** The most tests any baseline run reported before the fix; 0 if none reported. */
function baselineCount({ before, baselineVersions }: FixEvidence): number {
  const counts = before
    .filter((run) => baselineVersions.includes(run.version))
    .map((run) => (run.result.kind === "report" ? run.result.results.length : 0));
  return Math.max(0, ...counts);
}

/** Other failures are allowed here: they become separate causes after the merge. */
function crashFixReasons(evidence: FixEvidence, version: string, results: TestResult[]): string[] {
  const expected = baselineCount(evidence);
  const left = results.filter((test) => !test.passed && apiOf(test.message) === evidence.cause.api);
  const reasons = left.length > 0 ? [`${version}: ${left.length} failure(s) of the targeted cause remain`] : [];
  if (expected === 0) reasons.push(`${version}: no baseline report before the fix, cannot compare`);
  else if (results.length < expected) reasons.push(`${version}: ${results.length} tests, the baseline has ${expected}`);
  return reasons;
}

/** After a crash fix every supported version must pass completely. */
function baselineReasons({ cause, before, after, baselineVersions }: FixEvidence): string[] {
  if (!before.some((run) => crashedOf(cause, run.result))) return [];
  return after.flatMap(({ version, result }) => {
    if (!baselineVersions.includes(version) || result.kind !== "report") return [];
    const failed = result.results.filter((test) => !test.passed).length;
    return failed > 0 ? [`${version}: the baseline does not fully pass: ${failed} failure(s)`] : [];
  });
}

function versionReasons(evidence: FixEvidence, { version, result }: VersionRun): string[] {
  const { cause, after } = evidence;
  const fixed = after.find((run) => run.version === version)?.result;
  if (!fixed) return [`${version}: not retested after the fix`];
  if (fixed.kind !== "report") return [`${version}: after the fix: ${fixed.kind}: ${fixed.message}`];
  if (crashedOf(cause, result)) return crashFixReasons(evidence, version, fixed.results);
  const left = remaining(cause, fixed.results);
  const reasons = left > 0 ? [`${version}: ${left} failure(s) of the targeted cause remain`] : [];
  if (result.kind !== "report") return [...reasons, `${version}: no report before the fix, cannot compare`];
  return [...reasons, ...comparisonReasons(version, result.results, fixed.results)];
}

/** The cause must be visible before the fix, or "zero remaining" proves nothing. */
function observed(cause: Cause, before: VersionRun[]): boolean {
  return before.some(
    ({ result }) => crashedOf(cause, result) || (result.kind === "report" && remaining(cause, result.results) > 0),
  );
}

/** Accepts a fix only if nothing speaks against it; otherwise returns every reason. */
export function verifyFix(evidence: FixEvidence): Verdict {
  const { cause, before, after, changes } = evidence;
  const reasons = [
    ...(changes.length === 0 ? ["the diff is empty"] : []),
    ...(observed(cause, before) ? [] : ["the targeted cause was not observed before the fix"]),
    ...before.flatMap((run) => versionReasons(evidence, run)),
    ...baselineReasons(evidence),
    ...after
      .filter((run) => !before.some((old) => old.version === run.version))
      .map((run) => `${run.version}: no run before the fix, cannot compare`),
    ...changes.flatMap(changeReasons),
  ];
  return reasons.length === 0 ? { accepted: true } : { accepted: false, reasons };
}
