import { isDeepStrictEqual } from "node:util";
import { type Cause, isTestPath, normaliseMessage, sourceFrame, tally, type VersionRun } from "./classify.ts";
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
  if (paths.some((path) => fileName(path) === "package.json")) reasons.push(...manifestReason(change));
  return reasons;
}

/** Failures of the targeted cause; line numbers are ignored because the fix moves lines. */
function remaining(cause: Cause, results: TestResult[]): number {
  const tests = new Set(cause.testIds);
  return results.filter(
    (test) =>
      !test.passed &&
      normaliseMessage(test.message) === cause.message &&
      (tests.has(test.testId) || sourceFrame(test.stack)?.file === cause.frame.file),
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

function versionReasons(cause: Cause, { version, result }: VersionRun, after: VersionRun[]): string[] {
  const fixed = after.find((run) => run.version === version)?.result;
  if (!fixed) return [`${version}: not retested after the fix`];
  if (fixed.kind !== "report") return [`${version}: after the fix: ${fixed.kind}: ${fixed.message}`];
  const left = remaining(cause, fixed.results);
  const reasons = left > 0 ? [`${version}: ${left} failure(s) of the targeted cause remain`] : [];
  if (result.kind !== "report") return [...reasons, `${version}: no report before the fix, cannot compare`];
  return [...reasons, ...comparisonReasons(version, result.results, fixed.results)];
}

/** The cause must be visible before the fix, or "zero remaining" proves nothing. */
function observed(cause: Cause, before: VersionRun[]): boolean {
  return before.some((run) => run.result.kind === "report" && remaining(cause, run.result.results) > 0);
}

/** Accepts a fix only if nothing speaks against it; otherwise returns every reason. */
export function verifyFix({ cause, before, after, changes }: FixEvidence): Verdict {
  const reasons = [
    ...(changes.length === 0 ? ["the diff is empty"] : []),
    ...(observed(cause, before) ? [] : ["the targeted cause was not observed before the fix"]),
    ...before.flatMap((run) => versionReasons(cause, run, after)),
    ...after
      .filter((run) => !before.some((old) => old.version === run.version))
      .map((run) => `${run.version}: no run before the fix, cannot compare`),
    ...changes.flatMap(changeReasons),
  ];
  return reasons.length === 0 ? { accepted: true } : { accepted: false, reasons };
}
