import { sep } from "node:path";
import type { ReportFormat } from "./targets.ts";

export interface TestResult {
  /** Not necessarily unique: a suite may repeat a title, so compare by counts. */
  testId: string;
  passed: boolean;
  message: string;
  stack: string;
}

/** A run without a complete, consistent report is a crash, never "zero failures". */
export type ReportOutcome =
  | { kind: "report"; results: TestResult[] }
  | { kind: "crash"; reason: string; message: string; stack: string };

export interface ReportOptions {
  stderr?: string;
  /** Exit code of the test command, when it exited. */
  exitCode?: number;
  /** Folder the tests ran in; stripped from ids, messages and stacks. */
  rootDir?: string;
}

class BadReport extends Error {}

const ANSI = /\u001b\[[0-9;]*m/g;
const EXCERPT = 8000;

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string => (typeof value === "string" ? value : "");

function objects(value: unknown, name: string): Json[] {
  if (!Array.isArray(value) || !value.every(isObject)) throw new BadReport(`report field ${name} is not a list`);
  return value;
}

/** Index just past the brace that closes the object opening at `start`, or -1. */
function objectEnd(text: string, start: number): number {
  const token = /"(?:[^"\\\n]|\\.)*"|[{}]/g;
  token.lastIndex = start;
  let depth = 0;
  for (let match = token.exec(text); match; match = token.exec(text)) {
    if (match[0] === "{") depth++;
    else if (match[0] === "}" && --depth === 0) return token.lastIndex;
  }
  return -1;
}

function parseObject(text: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Finds the single JSON report among other output. */
function findReport(output: string, isReport: (value: Json) => boolean): Json {
  const start = /(?:^\{)|(?:\{(?="(?:stats|num[A-Za-z]+)":))/gm;
  const found: Json[] = [];
  for (let match = start.exec(output); match; match = start.exec(output)) {
    const end = objectEnd(output, match.index);
    const value = end < 0 ? undefined : parseObject(output.slice(match.index, end));
    if (value === undefined || !isReport(value)) continue;
    found.push(value);
    start.lastIndex = end;
  }
  if (found.length > 1) throw new BadReport("more than one JSON report in the output");
  if (found[0] === undefined) throw new BadReport("no complete JSON report in the output");
  return found[0];
}

function mochaResult(entry: Json, passed: boolean): TestResult {
  const err = isObject(entry.err) ? entry.err : {};
  const file = str(entry.file);
  const title = str(entry.fullTitle);
  if (!title) throw new BadReport("mocha test without fullTitle");
  return {
    testId: file ? `${file} :: ${title}` : title,
    passed,
    message: passed ? "" : str(err.message),
    stack: passed ? "" : str(err.stack),
  };
}

function parseMocha(output: string): TestResult[] {
  const report = findReport(output, (value) => isObject(value.stats) && Array.isArray(value.failures));
  const stats = report.stats as Json;
  const passes = objects(report.passes, "passes");
  const failures = objects(report.failures, "failures");
  if (stats.passes !== passes.length || stats.failures !== failures.length) {
    throw new BadReport("mocha stats disagree with the listed tests");
  }
  return [...passes.map((entry) => mochaResult(entry, true)), ...failures.map((entry) => mochaResult(entry, false))];
}

/** An indented "at …" line, where a stack trace starts. */
const isFrame = (line: string): boolean => line.trimStart() !== line && line.trimStart().startsWith("at ");

function jestFailure(testId: string, details: string): TestResult {
  const clean = details.replace(ANSI, "");
  const lines = clean.split("\n");
  const frame = lines.findIndex((line, index) => index > 0 && isFrame(line));
  const message = lines.slice(0, frame < 0 ? lines.length : frame).join("\n").trim();
  return { testId, passed: false, message, stack: clean };
}

function jestSuite(suite: Json): TestResult[] {
  const file = str(suite.name);
  const assertions = objects(suite.assertionResults, "assertionResults");
  const results = assertions.flatMap((test): TestResult[] => {
    const testId = `${file} :: ${str(test.fullName)}`;
    if (test.status === "passed") return [{ testId, passed: true, message: "", stack: "" }];
    if (test.status !== "failed") return []; // pending, skipped, todo
    const details = Array.isArray(test.failureMessages) ? test.failureMessages.join("\n") : "";
    return [jestFailure(testId, details)];
  });
  // A suite can fail outside any test: it did not load, or a hook threw.
  if (suite.status === "failed" && !results.some((result) => !result.passed)) {
    results.push(jestFailure(`${file} :: (suite failed to run)`, str(suite.message)));
  }
  return results;
}

function parseJest(output: string): TestResult[] {
  const report = findReport(output, (value) => "numTotalTests" in value && Array.isArray(value.testResults));
  const results = objects(report.testResults, "testResults").flatMap(jestSuite);
  const failed = results.filter((result) => !result.passed).length;
  if (typeof report.numFailedTests !== "number" || failed < report.numFailedTests) {
    throw new BadReport("jest numFailedTests disagrees with the listed tests");
  }
  return results;
}

interface TapPoint {
  indent: number;
  ok: boolean;
  skipped: boolean;
  testId: string;
  diagnostics: string[];
  childFailed: boolean;
  hasChildren: boolean;
}

interface PointLine {
  indent: number;
  ok: boolean;
  /** What follows the number and dash: the description and any directive. */
  rest: string;
}

/** Cuts an anchored prefix off, if it is there. */
const without = (text: string, prefix: RegExp): string => text.slice(prefix.exec(text)?.[0].length ?? 0);

/** An "ok" or "not ok" line, or undefined. */
function pointLine(line: string): PointLine | undefined {
  const body = line.trimStart();
  const ok = !body.startsWith("not ");
  const word = ok ? body : body.slice(4);
  if (!word.startsWith("ok") || /^\w/.test(word.slice(2))) return undefined;
  const rest = without(without(word.slice(2), /^\s+\d+/), /^\s+-/).trimStart();
  return { indent: line.length - body.length, ok, rest };
}

/** Where a "# skip" or "# todo" directive starts, or -1. */
function directiveAt(text: string): number {
  for (let at = text.indexOf("#"); at >= 0; at = text.indexOf("#", at + 1)) {
    const spaced = at > 0 && text[at - 1]!.trim() === "";
    if (spaced && /^(?:skip|todo)\b/i.test(text.slice(at + 1).trimStart())) return at;
  }
  return -1;
}

/** Trailing summary comments that tape and node:test print; they are not test names. */
const TAP_SUMMARY = /^(tests|suites|pass|fail|cancelled|skipped|todo|duration_ms|ok|not ok)\b\s*[\d.]*$/;

/** Reads the indented `---` ... `...` block that may follow a point. */
function tapDiagnostics(lines: string[], from: number): string[] {
  if (lines[from]?.trim() !== "---") return [];
  const indent = lines[from]!.indexOf("-");
  const end = lines.findIndex((line, index) => index > from && line.trim() === "..." && line.indexOf(".") === indent);
  if (end < 0) throw new BadReport("unterminated TAP diagnostics");
  const block = lines.slice(from + 1, end);
  // Producers indent the fields by different amounts, so strip what they all share.
  const shared = Math.min(...block.filter((line) => line.trim()).map((line) => line.length - line.trimStart().length));
  return block.map((line) => line.slice(shared));
}

/** A YAML scalar or `|-` block from a diagnostics section. */
function yamlField(lines: string[], name: string): string {
  const at = lines.findIndex((line) => line.startsWith(`${name}:`));
  if (at < 0) return "";
  const value = lines[at]!.slice(name.length + 1).trim();
  if (!/^[|>]-?$/.test(value)) return value.replace(/^(['"])(.*)\1$/, "$2");
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => line !== "" && !/^\s/.test(line));
  return rest.slice(0, end < 0 ? rest.length : end).map((line) => line.trim()).join("\n").trim();
}

function tapResult(point: TapPoint): TestResult {
  const { testId, ok: passed, diagnostics } = point;
  if (passed) return { testId, passed, message: "", stack: "" };
  const message = yamlField(diagnostics, "message") || yamlField(diagnostics, "error") || diagnostics.join("\n") || testId;
  return { testId, passed, message, stack: yamlField(diagnostics, "stack") };
}

class TapReader {
  points: TapPoint[] = [];
  plan: number | undefined;
  private comment = "";
  private subtests: { indent: number; name: string }[] = [];
  /** Finished points still waiting for the parent that summarises them. */
  private open: TapPoint[] = [];

  read(lines: string[]): void {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (line.startsWith("Bail out!")) throw new BadReport(line);
      const point = pointLine(line);
      if (point) i += this.add(point, tapDiagnostics(lines, i + 1));
      else this.other(line);
    }
  }

  private other(line: string): void {
    const plan = /^1\.\.(\d+)\b/.exec(line);
    if (plan) this.plan = Number(plan[1]);
    const comment = /^(\s*)# (.*)$/.exec(line);
    if (!comment) return;
    const [, space = "", value = ""] = comment;
    const subtest = /^Subtest: (.*)$/.exec(value);
    if (subtest) this.subtests.push({ indent: space.length, name: subtest[1]! });
    else if (space === "" && !TAP_SUMMARY.test(value)) this.comment = value;
  }

  /** Records a point and returns how many diagnostic lines it used. */
  private add({ indent, ok, rest }: PointLine, diagnostics: string[]): number {
    const directive = directiveAt(rest);
    const description = (directive < 0 ? rest : rest.slice(0, directive)).trim();
    while ((this.subtests.at(-1)?.indent ?? -1) >= indent) this.subtests.pop();
    const path = [this.comment, ...this.subtests.map((subtest) => subtest.name), description];
    const children = this.open.filter((point) => point.indent > indent);
    this.open = this.open.filter((point) => point.indent <= indent);
    const point = {
      indent,
      ok,
      skipped: directive >= 0,
      testId: path.filter(Boolean).join(" > "),
      diagnostics,
      hasChildren: children.length > 0,
      childFailed: children.some((child) => child.childFailed || (!child.ok && !child.skipped)),
    };
    this.open.push(point);
    this.points.push(point);
    return diagnostics.length > 0 ? diagnostics.length + 2 : 0;
  }
}

/** A parent only counts when it failed on its own, not because a child did. */
const countsAsTest = (point: TapPoint): boolean =>
  !point.skipped && (!point.hasChildren || (!point.ok && !point.childFailed));

function parseTap(output: string): TestResult[] {
  const reader = new TapReader();
  reader.read(output.split(/\r?\n/));
  if (reader.plan === undefined) throw new BadReport("TAP output has no plan: the run did not finish");
  const top = reader.points.filter((point) => point.indent === 0).length;
  if (top !== reader.plan) throw new BadReport(`TAP plan says ${reader.plan} tests, found ${top}`);
  return reader.points.filter(countsAsTest).map(tapResult);
}

const PARSERS: Record<ReportFormat, (output: string) => TestResult[]> = {
  "mocha-json": parseMocha,
  "jest-json": parseJest,
  tap: parseTap,
};

/** Makes paths under rootDir relative, so runs in different folders compare equal. */
function relativise(value: string, rootDir: string | undefined): string {
  if (!rootDir) return value;
  const root = rootDir.endsWith(sep) ? rootDir : rootDir + sep;
  return value.replaceAll(`file://${root}`, "").replaceAll(root, "");
}

function crash(reason: string, output: string, options: ReportOptions): ReportOutcome {
  const all = relativise(`${options.stderr ?? ""}\n${output}`.replace(ANSI, ""), options.rootDir).trim();
  // A line that starts with the error's name beats one that merely mentions it, as "throw new TypeError(" does.
  const line = /^(?:[A-Z]\w*)?(?:Error|Exception)\b.*$/m.exec(all) ?? /^.*(?:Error|Exception)\b.*$/m.exec(all);
  const message = line?.[0].trim() ?? reason;
  const from = Math.max(all.indexOf(message), 0);
  return { kind: "crash", reason, message, stack: all.slice(from, from + EXCERPT) };
}

function invalidRun(results: TestResult[], exitCode: number | undefined): string | undefined {
  if (results.length === 0) return "the report contains no tests";
  if (exitCode && results.every((result) => result.passed)) return `exit code ${exitCode} but no failing test reported`;
  return undefined;
}

export function parseReport(format: ReportFormat, output: string, options: ReportOptions = {}): ReportOutcome {
  let results: TestResult[];
  try {
    results = PARSERS[format](output);
  } catch (error) {
    if (!(error instanceof BadReport)) throw error;
    return crash(error.message, output, options);
  }
  const problem = invalidRun(results, options.exitCode);
  if (problem) return crash(problem, output, options);
  const clean = (value: string) => relativise(value, options.rootDir);
  return {
    kind: "report",
    results: results.map(({ testId, passed, message, stack }) => ({
      testId: clean(testId),
      passed,
      message: clean(message),
      stack: clean(stack),
    })),
  };
}
