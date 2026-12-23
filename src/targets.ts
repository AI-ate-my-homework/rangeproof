import { readFileSync } from "node:fs";
import { assertSafeId } from "./log.ts";

export type ReportFormat = "mocha-json" | "tap" | "jest-json";

export interface Target {
  name: string;
  /** GitHub "owner/repo". */
  upstreamRepo: string;
  forkRepo: string;
  baseBranch: string;
  /** Full 40-character commit SHA. */
  commit: string;
  peerName: string;
  baselineVersions: string[];
  newVersions: string[];
  installArgs: string[];
  /** Exact `name@version` specs installed next to the peer. */
  extraPackages: string[];
  testCommand: string[];
  reportFormat: ReportFormat;
  timeoutMs: number;
  /** SonarQube Cloud project of the fork. Without it no fix is ever merged. */
  sonarProjectKey?: string;
}

export const REPORT_FORMATS: readonly ReportFormat[] = ["mocha-json", "tap", "jest-json"];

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

const FIELDS: Record<keyof Target, [Check, string]> = {
  sonarProjectKey: [optional(matches(/^[A-Za-z0-9_.:-]+$/)), "a SonarQube project key, or absent"],
  name: [text(isSafeName), "letters, digits, '-' or '_'"],
  upstreamRepo: [matches(REPO), "owner/repo"],
  forkRepo: [matches(REPO), "owner/repo"],
  baseBranch: [matches(BRANCH), "a branch name"],
  commit: [matches(COMMIT), "a full 40-character lowercase SHA"],
  peerName: [text(isPackageName), "an npm package name outside @omega"],
  baselineVersions: [list(matches(VERSION), 1), "a non-empty array of versions"],
  newVersions: [list(matches(VERSION), 1), "a non-empty array of versions"],
  installArgs: [list(text((arg) => ALLOWED_INSTALL_ARGS.includes(arg)), 0), `an array drawn from ${ALLOWED_INSTALL_ARGS.join(" ")}`],
  extraPackages: [list(text(isPackageSpec), 0), "an array of name@version specs outside @omega"],
  testCommand: [list(text((arg) => arg.length > 0 && !arg.includes("\0")), 1), "a non-empty argv array"],
  reportFormat: [text((value) => (REPORT_FORMATS as readonly string[]).includes(value)), REPORT_FORMATS.join(", ")],
  timeoutMs: [
    (value) => Number.isInteger(value) && (value as number) > 0 && (value as number) <= MAX_TIMEOUT_MS,
    `an integer from 1 to ${MAX_TIMEOUT_MS}`,
  ],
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

export function loadTargets(path: string): Target[] {
  return parseTargets(JSON.parse(readFileSync(path, "utf8")));
}
