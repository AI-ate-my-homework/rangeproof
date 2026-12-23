import { readFileSync } from "node:fs";
import { assertSafeId } from "./log.ts";
import { parseReport, type ReportOptions, type ReportOutcome } from "./reports.ts";

export type ReportFormat = "mocha-json" | "tap" | "jest-json";
/** "exit-code": a plain script with no per-test report. */
export type TargetReport = ReportFormat | "exit-code";

export interface Target {
  name: string;
  /** GitHub "owner/repo". */
  upstreamRepo: string;
  forkRepo: string;
  /** Absent: the fork's default branch, read live from the fork. Never assumed to be "main". */
  baseBranch?: string;
  /** Full 40-character commit SHA, for reference only: the base commit is read live from the fork. */
  commit?: string;
  peerName: string;
  baselineVersions: string[];
  newVersions: string[];
  installArgs: string[];
  /** Exact `name@version` specs installed next to the peer. */
  extraPackages: string[];
  /**
   * More specs for some peer majors: "10" is that major only, "9+" that major and newer. A spec here
   * replaces the extraPackages entry of the same name; an exact major replaces a "+" entry.
   */
  versionPackages?: Record<string, string[]>;
  testCommand: string[];
  reportFormat: TargetReport;
  timeoutMs: number;
  /** SonarQube Cloud project of the fork. Without it no fix is ever merged. */
  sonarProjectKey?: string;
  /** Preload shim/rule-tester-adapter.cjs for tests written in the eslintrc RuleTester format. */
  adapter?: "rule-tester";
}

export const REPORT_FORMATS: readonly TargetReport[] = ["mocha-json", "tap", "jest-json", "exit-code"];

/** npm flags a target may add. An allowlist, so nothing can undo --ignore-scripts or swallow it. */
export const ALLOWED_INSTALL_ARGS: readonly string[] = [
  "--legacy-peer-deps",
  "--strict-peer-deps",
  "--no-audit",
  "--no-fund",
  "--no-package-lock",
  "--no-save",
  "--include=dev",
  "--force",
];

export const MAX_TIMEOUT_MS = 2 * 60 * 60 * 1000;

const PACKAGE_NAME = /^(@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*$/;
const VERSION = /^[~^]?\d+(\.(\d+|x)){0,2}(-[0-9A-Za-z.-]+)?$/;
const REPO = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9_./-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;
const MAJOR_KEY = /^\d+\+?$/;

/** True for a registry package that may be installed; the @omega scope never may. */
export function isPackageName(name: string): boolean {
  return PACKAGE_NAME.test(name) && !name.startsWith("@omega/");
}

/** True for `name@version` from the registry (no URLs, paths, tags or flags). */
export function isPackageSpec(spec: string): boolean {
  const at = spec.lastIndexOf("@");
  return at > 0 && isPackageName(spec.slice(0, at)) && VERSION.test(spec.slice(at + 1));
}

type Check = (value: unknown) => boolean;

const text = (test: (value: string) => boolean): Check => (value) => typeof value === "string" && test(value);
const matches = (pattern: RegExp): Check => text((value) => pattern.test(value));
const list = (item: Check, minimum: number): Check => (value) =>
  Array.isArray(value) && value.length >= minimum && value.every(item);

function isSafeName(value: string): boolean {
  try {
    assertSafeId(value);
    return true;
  } catch {
    return false;
  }
}

const optional = (check: Check): Check => (value) => value === undefined || check(value);

const isVersionPackages: Check = (value) =>
  isObject(value) &&
  Object.entries(value).every(([key, specs]) => MAJOR_KEY.test(key) && list(text(isPackageSpec), 1)(specs));

/** True for a plain branch name. */
export const isBranchName = (name: string): boolean => BRANCH.test(name);

const FIELDS: Record<keyof Target, [Check, string]> = {
  sonarProjectKey: [optional(matches(/^[A-Za-z0-9_.:-]+$/)), "a SonarQube project key, or absent"],
  name: [text(isSafeName), "letters, digits, '-' or '_'"],
  upstreamRepo: [matches(REPO), "owner/repo"],
  forkRepo: [matches(REPO), "owner/repo"],
  baseBranch: [optional(matches(BRANCH)), "a branch name, or absent"],
  commit: [optional(matches(COMMIT)), "a full 40-character lowercase SHA, or absent"],
  peerName: [text(isPackageName), "an npm package name outside @omega"],
  baselineVersions: [list(matches(VERSION), 1), "a non-empty array of versions"],
  newVersions: [list(matches(VERSION), 1), "a non-empty array of versions"],
  installArgs: [list(text((arg) => ALLOWED_INSTALL_ARGS.includes(arg)), 0), `an array drawn from ${ALLOWED_INSTALL_ARGS.join(" ")}`],
  extraPackages: [list(text(isPackageSpec), 0), "an array of name@version specs outside @omega"],
  versionPackages: [
    optional(isVersionPackages),
    "an object from a major such as \"10\" or \"9+\" to name@version specs outside @omega, or absent",
  ],
  testCommand: [list(text((arg) => arg.length > 0 && !arg.includes("\0")), 1), "a non-empty argv array"],
  reportFormat: [text((value) => (REPORT_FORMATS as readonly string[]).includes(value)), REPORT_FORMATS.join(", ")],
  timeoutMs: [
    (value) => Number.isInteger(value) && (value as number) > 0 && (value as number) <= MAX_TIMEOUT_MS,
    `an integer from 1 to ${MAX_TIMEOUT_MS}`,
  ],
  adapter: [(value) => value === undefined || value === "rule-tester", "\"rule-tester\", or absent"],
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Rules that involve more than one field; only checked once every field is valid. */
function crossErrors(target: Target): string[] {
  const errors: string[] = [];
  if (target.forkRepo.toLowerCase() === target.upstreamRepo.toLowerCase()) {
    errors.push("forkRepo must differ from upstreamRepo");
  }
  if (target.newVersions.some((version) => target.baselineVersions.includes(version))) {
    errors.push("newVersions must not repeat a baseline version");
  }
  return errors;
}

function targetErrors(value: unknown): string[] {
  if (!isObject(value)) return ["must be an object"];
  const errors = Object.keys(value)
    .filter((key) => !Object.hasOwn(FIELDS, key))
    .map((key) => `unknown field ${key}`);
  for (const [key, [check, expected]] of Object.entries(FIELDS)) {
    if (!check(value[key])) errors.push(`${key} must be ${expected}`);
  }
  return errors.length > 0 ? errors : crossErrors(value as unknown as Target);
}

/** Validates a parsed targets file, throwing one error that lists every problem. */
export function parseTargets(value: unknown): Target[] {
  if (!Array.isArray(value)) throw new Error("targets must be an array");
  const errors = value.flatMap((entry, index) => targetErrors(entry).map((error) => `targets[${index}]: ${error}`));
  const names = value.map((entry) => (isObject(entry) ? entry.name : undefined));
  names.forEach((name, index) => {
    if (typeof name === "string" && names.indexOf(name) !== index) errors.push(`targets[${index}]: duplicate name ${name}`);
  });
  if (errors.length > 0) throw new Error(`invalid targets:\n${errors.join("\n")}`);
  return value as Target[];
}

const majorOf = (version: string): number => Number(/\d+/.exec(version)?.[0]);

const packageName = (spec: string): string => spec.slice(0, spec.lastIndexOf("@"));

/** The versionPackages that apply to a peer version, weakest first. */
export function pinsFor({ versionPackages = {} }: Target, version: string): string[] {
  const major = majorOf(version);
  const from = Object.keys(versionPackages)
    .filter((key) => key.endsWith("+") && major >= majorOf(key))
    .sort((a, b) => majorOf(a) - majorOf(b));
  const specs = [...from, String(major)].flatMap((key) => versionPackages[key] ?? []);
  return [...new Map(specs.map((spec) => [packageName(spec), spec])).values()];
}

/** Everything installed next to the peer for one of its versions. */
export function packagesFor(target: Target, version: string): string[] {
  const specs = [...target.extraPackages, ...pinsFor(target, version)];
  return [...new Map(specs.map((spec) => [packageName(spec), spec])).values()];
}

const SCRIPT_TEST = "test script";
const ERROR_LINE = /^[A-Za-z]*(?:Error|Exception)\b.*$/m;

/** The whole script is one test; a run without an exit code is a crash. */
function exitCodeReport(output: string, { stderr = "", exitCode, rootDir }: ReportOptions): ReportOutcome {
  let all = `${stderr}\n${output}`.replace(/\u001b\[[0-9;]*m/g, "").trim();
  if (rootDir) {
    const root = rootDir.endsWith("/") ? rootDir : `${rootDir}/`;
    all = all.replaceAll(`file://${root}`, "").replaceAll(root, "");
  }
  if (exitCode === 0) return { kind: "report", results: [{ testId: SCRIPT_TEST, passed: true, message: "", stack: "" }] };
  const error = ERROR_LINE.exec(all);
  const message = error?.[0].trim() ?? `exit code ${exitCode}`;
  const stack = error ? all.slice(error.index, error.index + 8000) : all.slice(-8000);
  if (exitCode === undefined) return { kind: "crash", reason: "the test script did not exit", message, stack };
  return { kind: "report", results: [{ testId: SCRIPT_TEST, passed: false, message, stack }] };
}

/** Reads a test run in the target's report format. */
export function parseTestRun(format: TargetReport, output: string, options: ReportOptions = {}): ReportOutcome {
  return format === "exit-code" ? exitCodeReport(output, options) : parseReport(format, output, options);
}

export function loadTargets(path: string): Target[] {
  return parseTargets(JSON.parse(readFileSync(path, "utf8")));
}
