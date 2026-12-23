import type { ReportOutcome, TestResult } from "./reports.ts";

export type RunResult = ReportOutcome | { kind: "install-failure"; message: string };

export interface VersionRun {
  version: string;
  result: RunResult;
}

export type Category = "source-break" | "test-tooling" | "install-failure" | "crash" | "unknown";

export interface Failure {
  testId: string;
  category: Category;
  message: string;
  stack: string;
}

export interface Frame {
  file: string;
  line: number;
}

/** One root cause: a normalised message raised from one place in the package's source. */
export interface Cause {
  message: string;
  frame: Frame;
  /** Failures across all new versions. */
  count: number;
  testIds: string[];
  versions: string[];
}

export interface VersionClassification {
  version: string;
  /** "unknown" means tests vanished without failing, so the version cannot be called clean. */
  status: "clean" | "broken" | "install-failure" | "crash" | "unknown";
  failures: Failure[];
  /** Tests the baseline ran that this version did not report. */
  missing: string[];
}

export type Classification =
  | { kind: "unknown"; reason: string }
  | { kind: "classified"; preExisting: string[]; versions: VersionClassification[]; causes: Cause[] };

const HARNESS_MESSAGES = [
  /^Invalid error property name\b/,
  /^(?:A )?(?:Valid|Invalid|Test) test case\b/i,
  /^Test case\b.*\b(?:must|should)\b/i,
  /^(?:Did not specify errors|Duplicate test case|Test Scenarios for rule)\b/,
  /^(?:Error|Message) (?:should|must) (?:be|have|specify)\b/i,
];
const HARNESS_FRAME = /rule-?tester|test-?harness/i;

const REMOVED_API = [
  /\bis not a (?:function|constructor)\b/,
  /\bdoes not provide an export named\b/,
  /\bis not defined by "exports"|\bERR_PACKAGE_PATH_NOT_EXPORTED\b/,
  /\bCannot find module '[^'./][^']*'/,
  /\bClass extends value undefined\b/,
];

const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|__mocks__|specs?|fixtures|__fixtures__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)tests?\.[cm]?[jt]sx?$/;

export const isTestPath = (path: string): boolean => TEST_PATH.test(path);

/** `at fn (file:line:col)` and `at file:line:col`; injected "roughly at" lines do not match. */
const FRAME = /^\s*at (?:.*\()?([^()]+?):(\d+):\d+\)?\s*$/;

/**
 * The frame that made the failing call, if it is in the package's own source. Paths must be
 * relative to the package (see parseReport's rootDir); test-file frames are passed over.
 */
export function sourceFrame(stack: string): Frame | undefined {
  for (const line of stack.split("\n")) {
    const match = FRAME.exec(line);
    if (!match) continue;
    const [, file = "", number] = match;
    if (file.startsWith("node:") || isTestPath(file)) continue;
    const outside = file.startsWith("/") || file.startsWith("<") || /(?:^|\/)node_modules\//.test(file);
    return outside ? undefined : { file: file.replace(/^\.\//, ""), line: Number(number) };
  }
  return undefined;
}

/** The first message line without the rule name, so one broken API reads the same everywhere. */
export function normaliseMessage(message: string): string {
  return (message.trim().split("\n")[0] ?? "")
    .replace(/^(?:[A-Z]\w*Error(?: \[\w+\])?: )/, "")
    .replace(/^Error while loading rule '[^']*': /, "")
    .replace(/\s+/g, " ")
    .trim();
}

function categorise(message: string, stack: string): Category {
  const normalised = normaliseMessage(message);
  const fromHarness = stack === "" || HARNESS_FRAME.test(stack);
  if (fromHarness && HARNESS_MESSAGES.some((pattern) => pattern.test(normalised))) return "test-tooling";
  const removed = REMOVED_API.some((pattern) => pattern.test(message));
  return removed && sourceFrame(stack) ? "source-break" : "unknown";
}

/** Passing and failing counts per test id; ids may repeat within a run. */
export function tally(results: TestResult[]): Map<string, { passed: number; failed: number }> {
  const counts = new Map<string, { passed: number; failed: number }>();
  for (const { testId, passed } of results) {
    const count = counts.get(testId) ?? { passed: 0, failed: 0 };
    count[passed ? "passed" : "failed"]++;
    counts.set(testId, count);
  }
  return counts;
}

/** What the baseline runs showed, per test id (the most seen in any one run). */
interface Baseline {
  runs: Map<string, number>;
  /** Normalised messages of the failures. */
  failures: Map<string, string[]>;
}

function readBaseline(results: TestResult[], known: Baseline): void {
  for (const [testId, { passed, failed }] of tally(results)) {
    known.runs.set(testId, Math.max(known.runs.get(testId) ?? 0, passed + failed));
    if (failed <= (known.failures.get(testId)?.length ?? 0)) continue;
    const messages = results.filter((test) => !test.passed && test.testId === testId);
    known.failures.set(testId, messages.map((test) => normaliseMessage(test.message)));
  }
}

/**
 * Drops pre-existing failures. A repeated title excuses only as many failures as the baseline had,
 * matching equal messages first.
 */
function newFailures(results: TestResult[], known: Baseline): TestResult[] {
  const left = new Map([...known.failures].map(([testId, messages]) => [testId, [...messages]]));
  const unmatched = results.filter((test) => {
    if (test.passed) return false;
    const messages = left.get(test.testId);
    const at = messages?.indexOf(normaliseMessage(test.message)) ?? -1;
    if (at >= 0) messages!.splice(at, 1);
    return at < 0;
  });
  return unmatched.filter((test) => left.get(test.testId)?.pop() === undefined);
}

function classifyVersion({ version, result }: VersionRun, baseline: Baseline): VersionClassification {
  if (result.kind !== "report") {
    const stack = result.kind === "crash" ? result.stack : "";
    const failure = { testId: "", category: result.kind, message: result.message, stack };
    return { version, status: result.kind, failures: [failure], missing: [] };
  }
  const failures = newFailures(result.results, baseline)
    .map(({ testId, message, stack }) => ({ testId, category: categorise(message, stack), message, stack }));
  const present = tally(result.results);
  const missing = [...baseline.runs]
    .filter(([testId, runs]) => runs > (present.get(testId)?.passed ?? 0) + (present.get(testId)?.failed ?? 0))
    .map(([testId]) => testId);
  const status = failures.length > 0 ? "broken" : missing.length > 0 ? "unknown" : "clean";
  return { version, status, failures, missing };
}

function addToCause(causes: Map<string, Cause>, version: string, failure: Failure): void {
  const frame = sourceFrame(failure.stack)!;
  const message = normaliseMessage(failure.message);
  const key = JSON.stringify([message, frame.file, frame.line]);
  const cause = causes.get(key) ?? { message, frame, count: 0, testIds: [], versions: [] };
  cause.count++;
  if (!cause.testIds.includes(failure.testId)) cause.testIds.push(failure.testId);
  if (!cause.versions.includes(version)) cause.versions.push(version);
  causes.set(key, cause);
}

function groupCauses(versions: VersionClassification[]): Cause[] {
  const causes = new Map<string, Cause>();
  for (const { version, failures } of versions) {
    for (const failure of failures) {
      if (failure.category === "source-break") addToCause(causes, version, failure);
    }
  }
  return [...causes.values()].sort((a, b) => b.count - a.count);
}

export function classify(baseline: VersionRun[], newer: VersionRun[]): Classification {
  if (baseline.length === 0 || newer.length === 0) {
    return { kind: "unknown", reason: "need at least one baseline run and one new-version run" };
  }
  const known: Baseline = { runs: new Map(), failures: new Map() };
  for (const { version, result } of baseline) {
    if (result.kind !== "report") return { kind: "unknown", reason: `baseline ${version}: ${result.kind}: ${result.message}` };
    readBaseline(result.results, known);
  }
  const versions = newer.map((run) => classifyVersion(run, known));
  return { kind: "classified", preExisting: [...known.failures.keys()], versions, causes: groupCauses(versions) };
}
