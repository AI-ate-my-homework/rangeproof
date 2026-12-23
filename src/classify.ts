import type { AdapterReading } from "./adapter.ts";
import type { ReportOutcome, TestResult } from "./reports.ts";

export type RunResult = ReportOutcome | { kind: "install-failure"; message: string };

export interface VersionRun {
  version: string;
  result: RunResult;
  /** Set for targets tested through the adapter. */
  adapter?: AdapterReading;
  /** Packages installed for this peer version only. */
  pins?: string[];
}

export type Category = "source-break" | "test-tooling" | "install-failure" | "crash" | "unknown";

export interface Failure {
  testId: string;
  category: Category;
  message: string;
  stack: string;
  /** Where the package's source is at fault; set for source breaks. */
  frame?: Frame;
}

export interface Frame {
  file: string;
  /** 0 when only the file is known, from the tested rule. */
  line: number;
}

/** One place in the package's source, and how many failures are raised there. */
export interface Site extends Frame {
  count: number;
}

/** One thing to fix: a removed API, or else one crash message, at every place it is raised. */
export interface Cause {
  /** The removed API's name, or else the normalised message. */
  api: string;
  /** The first normalised message seen for it. */
  message: string;
  /** The place with the most failures. */
  frame: Frame;
  /** Every place, most failures first. */
  sites: Site[];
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
  /^Error at index \d+ has suggestions\. Please specify 'suggestions'/,
];
const HARNESS_FRAME = /rule-?tester|test-?harness/i;
/** Under jest the harness's reason is inside an `assert(received)` block, not on the first line. */
const HARNESS_DETAIL = /\bMessage:\s+(?:detected duplicate test case\b|Error at index \d+ has suggestions\. Please specify 'suggestions')/;

const REMOVED_API = [
  /\bis not a (?:function|constructor)\b/,
  /\bdoes not provide an export named\b/,
  /\bis not defined by "exports"|\bERR_PACKAGE_PATH_NOT_EXPORTED\b/,
  /\bCannot find module '[^'./][^']*'/,
  /\bClass extends value undefined\b/,
  // Members of context.parserServices, which eslint 9 moved to sourceCode. Only the package's frame is blamed.
  /Cannot read propert(?:y|ies) of undefined \(reading '(?:esTreeNodeToTSNodeMap|tsNodeToESTreeNodeMap|hasFullTypeInformation)'\)/,
];

/** Removed APIs, under whichever message each one shows up with. */
const API_NAMES: [RegExp, (match: RegExpExecArray) => string][] = [
  [
    /\b(getSourceCode|getFilename|getPhysicalFilename|getScope|getAncestors|getDeclaredVariables|markVariableAsUsed|getCwd|isSpaceBetweenTokens|getComments|getJSDocComment)\b.* is not a function\b/,
    (match) => match[1]!,
  ],
  [/\bparserServices\b|\(reading '(?:esTreeNodeToTSNodeMap|tsNodeToESTreeNodeMap|hasFullTypeInformation)'\)/, () => "context.parserServices"],
  [/Key "rules": Key "[^"]+":\s*Value [\s\S]*should NOT have more than 0 items/, () => "meta.schema"],
  [/\bfunction-style rules\b|^Rule (?!must )?.*must be an object with a `create` method/i, () => "function-style rules"],
];

/** Breaks of the rule itself, which the tested rule can attribute when no frame does. */
const RULE_BREAKS = [
  /\bRule\b.* must be an object with a `create` method|\bfunction-style rules (?:are )?(?:no longer|not) supported\b/i,
  // A rule without meta.schema accepts no options.
  /Key "rules": Key "[^"]+":\s*Value [\s\S]*should NOT have more than 0 items/,
  /\b(?:getSourceCode|getFilename|getPhysicalFilename|getScope|getAncestors|getDeclaredVariables|markVariableAsUsed|getCwd|isSpaceBetweenTokens)\b.* is not a function\b/,
  /Cannot read propert(?:y|ies) .*\bparserServices\b|\bparserServices\b.*\b(?:is undefined|is not)\b/,
];

const SHIM_FRAME = /(?:^|\/)rule-tester-(?:adapter|convert)\.cjs$/;
const RULE_FILE = /(?:^|\/)rules\/(.+?)(?:\/index)?\.[cm]?[jt]s$/;
const NAMED_RULE = /(?:rule '|Key "rules": Key "|^(?:\w*Error[^:]*: )?Rule (?!must ))([^'"\s]+)/;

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
    if (file.startsWith("node:") || isTestPath(file) || SHIM_FRAME.test(file)) continue;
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
    // eslint 10 names the rule, eslint 9 does not.
    .replace(/^Rule (?!must )\S+ must be an object/, "Rule must be an object")
    .replace(/\s+/g, " ")
    .trim();
}

/** What a failure is about, so that every place it happens is fixed by one job. */
export function apiOf(message: string): string {
  const text = normaliseMessage(message);
  for (const [pattern, name] of API_NAMES) {
    // The schema message names its rule only after the first line.
    const match = pattern.exec(text) ?? pattern.exec(message);
    if (match) return name(match);
  }
  return text;
}

/** The one rule file named by the error, or else by the test title; never a guess between two. */
function testedRule(testId: string, message: string, sourceFiles: string[]): Frame | undefined {
  const named = NAMED_RULE.exec(message)?.[1]?.replace(/^(?:rule-to-test\/|(?:.*\/)?rules\/)/, "");
  const title = testId.slice(testId.indexOf(" :: ") < 0 ? 0 : testId.indexOf(" :: ") + 4);
  const tested = (name: string) =>
    named === undefined ? title === name || title.startsWith(`${name} `) : named === name;
  const files = sourceFiles.filter((file) => {
    const name = RULE_FILE.exec(file)?.[1];
    return name !== undefined && !isTestPath(file) && tested(name);
  });
  return files.length === 1 ? { file: files[0]!, line: 0 } : undefined;
}

/** For a run that crashed on loading: the rule whose test file was loading, by its file name. */
function crashedRule(stack: string, sourceFiles: string[]): Frame | undefined {
  const tests = stackFiles(stack).filter(isTestPath);
  const stem = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/(?:\.(?:test|spec))?\.[cm]?[jt]sx?$/, "");
  return tests[0] === undefined ? undefined : testedRule(stem(tests[0]), "", sourceFiles);
}

/** The package's own files in a stack, innermost first. */
function stackFiles(stack: string): string[] {
  return stack.split("\n")
    .map((line) => FRAME.exec(line)?.[1] ?? "")
    .filter((file) => file !== "" && !file.startsWith("node:") && !SHIM_FRAME.test(file) && !/(?:^|\/)node_modules\//.test(file));
}

/** A test that builds `ESLint` with options a newer eslint removed, such as useEslintrc. */
function isTestSideOptions(message: string, stack: string): boolean {
  return /^(?:\w*Error: )?Invalid Options:/.test(message) && isTestPath(stackFiles(stack)[0] ?? "");
}

/** The place in the package's source to blame, if the failure is a source break. */
function breakFrame(testId: string, message: string, stack: string, sourceFiles: string[]): Frame | undefined {
  const ruleBreak = RULE_BREAKS.some((pattern) => pattern.test(message));
  if (!ruleBreak && !REMOVED_API.some((pattern) => pattern.test(message))) return undefined;
  const frame = sourceFrame(stack);
  if (frame || !ruleBreak) return frame;
  return testedRule(testId, message, sourceFiles) ?? (testId === "" ? crashedRule(stack, sourceFiles) : undefined);
}

function categorise(testId: string, message: string, stack: string, sourceFiles: string[]): Failure {
  const failure = { testId, message, stack };
  const fromHarness = stack === "" || HARNESS_FRAME.test(stack);
  const harness = fromHarness &&
    (HARNESS_DETAIL.test(message) || HARNESS_MESSAGES.some((pattern) => pattern.test(normaliseMessage(message))));
  if (harness || isTestSideOptions(message, stack)) {
    return { ...failure, category: "test-tooling" };
  }
  const frame = breakFrame(testId, message, stack, sourceFiles);
  return frame ? { ...failure, category: "source-break", frame } : { ...failure, category: "unknown" };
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

/** A run with no report. A rule break can crash the whole run, when the test file loads. */
function runFailure(result: Exclude<RunResult, { kind: "report" }>, sourceFiles: string[]): Failure {
  const { kind, message } = result;
  const stack = result.kind === "crash" ? result.stack : "";
  const frame = kind === "crash" ? breakFrame("", message, stack, sourceFiles) : undefined;
  const failure = { testId: "", message, stack };
  return frame ? { ...failure, category: "source-break", frame } : { ...failure, category: kind };
}

function classifyVersion({ version, result }: VersionRun, baseline: Baseline, sourceFiles: string[]): VersionClassification {
  if (result.kind !== "report") {
    return { version, status: result.kind, failures: [runFailure(result, sourceFiles)], missing: [] };
  }
  const failures = newFailures(result.results, baseline)
    .map(({ testId, message, stack }) => categorise(testId, message, stack, sourceFiles));
  const present = tally(result.results);
  const missing = [...baseline.runs]
    .filter(([testId, runs]) => runs > (present.get(testId)?.passed ?? 0) + (present.get(testId)?.failed ?? 0))
    .map(([testId]) => testId);
  const status = failures.length > 0 ? "broken" : missing.length > 0 ? "unknown" : "clean";
  return { version, status, failures, missing };
}

function addToCause(causes: Map<string, Cause>, version: string, failure: Failure): void {
  const frame = failure.frame!;
  const api = apiOf(failure.message);
  const cause = causes.get(api) ??
    { api, message: normaliseMessage(failure.message), frame, sites: [], count: 0, testIds: [], versions: [] };
  addSite(cause.sites, frame);
  cause.count++;
  if (!cause.testIds.includes(failure.testId)) cause.testIds.push(failure.testId);
  if (!cause.versions.includes(version)) cause.versions.push(version);
  causes.set(api, cause);
}

function addSite(sites: Site[], { file, line }: Frame): void {
  const site = sites.find((entry) => entry.file === file && entry.line === line);
  if (site) site.count++;
  else sites.push({ file, line, count: 1 });
}

function groupCauses(versions: VersionClassification[]): Cause[] {
  const causes = new Map<string, Cause>();
  for (const { version, failures } of versions) {
    for (const failure of failures) {
      if (failure.category === "source-break") addToCause(causes, version, failure);
    }
  }
  for (const cause of causes.values()) {
    cause.sites.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file) || a.line - b.line);
    cause.frame = { file: cause.sites[0]!.file, line: cause.sites[0]!.line };
  }
  return [...causes.values()].sort((a, b) => b.count - a.count);
}

/** `sourceFiles` (package-relative paths) lets a rule break be traced to the tested rule's file. */
export function classify(baseline: VersionRun[], newer: VersionRun[], sourceFiles: string[] = []): Classification {
  if (baseline.length === 0 || newer.length === 0) {
    return { kind: "unknown", reason: "need at least one baseline run and one new-version run" };
  }
  const known: Baseline = { runs: new Map(), failures: new Map() };
  for (const { version, result } of baseline) {
    if (result.kind !== "report") return { kind: "unknown", reason: `baseline ${version}: ${result.kind}: ${result.message}` };
    readBaseline(result.results, known);
  }
  const versions = newer.map((run) => classifyVersion(run, known, sourceFiles));
  return { kind: "classified", preExisting: [...known.failures.keys()], versions, causes: groupCauses(versions) };
}
