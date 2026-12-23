// Puts our reporters and rule-tester adapter into a throwaway copy of a target and reads back what was converted.
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { TargetReport } from "./targets.ts";

/** Both live in the tested copy only; a fix that contains either is refused. */
export const ADAPTER_FOLDER = ".rp-shim";
export const COUNTS_FILE = ".rp-counts.json";

const SHIM_DIR = fileURLToPath(new URL("../shim", import.meta.url));
const SHIM_FILES = ["rule-tester-adapter.cjs", "rule-tester-convert.cjs"];
const MAX_COUNTS_BYTES = 64 * 1024;

export interface AdapterCounts {
  eslintVersions: string[];
  converted: Record<string, number>;
  unconverted: Record<string, number>;
}

export type AdapterReading = AdapterCounts | { unknown: string };

const copyShim = (folder: string, file: string): string => {
  copyFileSync(join(SHIM_DIR, file), join(folder, file));
  return join(folder, file);
};

/** Copies the adapter into `folder`, removes any old counts, and returns the environment that loads it. */
function loadAdapter(root: string, folder: string): Record<string, string> {
  const counts = join(root, COUNTS_FILE);
  for (const path of [counts, `${counts}.lock`, `${counts}.tmp`]) rmSync(path, { recursive: true, force: true });
  for (const file of SHIM_FILES) copyShim(folder, file);
  return {
    NODE_OPTIONS: `--require "${join(folder, SHIM_FILES[0]!)}"`,
    RANGEPROOF_ADAPTER_COUNTS: counts,
  };
}

const JEST_MARKER = "/* rangeproof-adapter */";

/**
 * Jest compiles modules itself, past the preload's hook, so eslint 9+'s RuleTester in the throwaway
 * copy gets the adapter line on disk. A file that resolves outside the copy is never written.
 */
function adaptForJest(root: string, folder: string): void {
  const eslint = join(root, "node_modules", "eslint");
  const file = join(eslint, "lib", "rule-tester", "rule-tester.js");
  if (!existsSync(file) || !realpathSync(file).startsWith(root + sep)) return;
  const { version } = JSON.parse(readFileSync(join(eslint, "package.json"), "utf8")) as { version: string };
  if (!(Number.parseInt(version, 10) >= 9) || readFileSync(file, "utf8").includes(JEST_MARKER)) return;
  const convert = JSON.stringify(join(folder, SHIM_FILES[1]!));
  const call = `require(${convert}).adapt(module.exports, ${JSON.stringify(version)})`;
  appendFileSync(file, `\n;module.exports = ${call}; ${JEST_MARKER}\n`);
}

/** Swaps mocha's `--reporter json` for ours; a command without it is left as it is. */
function mochaCommand(folder: string, command: string[]): string[] {
  const builtIn = (arg: string, index: number) =>
    arg === "--reporter=json" || (arg === "json" && command[index - 1] === "--reporter");
  if (!command.some((arg, index) => builtIn(arg, index))) return command;
  const reporter = copyShim(folder, "mocha-reporter.cjs");
  return command.map((arg, index) => {
    if (!builtIn(arg, index)) return arg;
    return arg === "json" ? reporter : `--reporter=${reporter}`;
  });
}

/** Swaps jest's `--json` for our reporter; last, so it cannot swallow the test paths after it. */
function jestCommand(folder: string, command: string[]): string[] {
  if (!command.includes("--json")) return command;
  const reporter = copyShim(folder, "jest-reporter.cjs");
  return [...command.filter((arg) => arg !== "--json"), `--reporters=${reporter}`];
}

const REPORTERS: Partial<Record<TargetReport, (folder: string, command: string[]) => string[]>> = {
  "mocha-json": mochaCommand,
  "jest-json": jestCommand,
};

export interface PreparedRun {
  command: string[];
  env: Record<string, string>;
}

/**
 * Makes `tree` ready for one test run: our reporter in place of the built-in JSON one and, if asked,
 * the adapter. Whatever the package had under our names is removed, never written through.
 */
export function prepareRun(tree: string, format: TargetReport, command: string[], adapter: boolean): PreparedRun {
  const root = realpathSync(tree);
  const folder = join(root, ADAPTER_FOLDER);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder);
  const env = adapter ? loadAdapter(root, folder) : {};
  if (adapter && format === "jest-json") adaptForJest(root, folder);
  return { env, command: REPORTERS[format]?.(folder, command) ?? command };
}

const isTally = (value: unknown): boolean =>
  typeof value === "object" && value !== null && !Array.isArray(value) &&
  Object.values(value).every((count) => Number.isInteger(count));

function isCounts(value: unknown): value is AdapterCounts {
  const counts = value as Partial<AdapterCounts> | null;
  return (
    Array.isArray(counts?.eslintVersions) && counts.eslintVersions.every((entry) => typeof entry === "string") &&
    isTally(counts.converted) && isTally(counts.unconverted)
  );
}

/** The file was written by third-party code, so anything odd about it is "unknown". */
export function readCounts(tree: string): AdapterReading {
  const file = join(tree, COUNTS_FILE);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { unknown: "no counts file: the adapter did not load" };
  if (!stat.isFile() || stat.size > MAX_COUNTS_BYTES) return { unknown: "the counts file is not a small regular file" };
  try {
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    return isCounts(value) ? value : { unknown: "the counts file has an unexpected shape" };
  } catch {
    return { unknown: "the counts file is not JSON" };
  }
}

const listed = (tally: Record<string, number>): string =>
  Object.entries(tally).map(([key, count]) => `${key} ${count}`).join(", ") || "none";

export function describeCounts(reading: AdapterReading): string {
  if ("unknown" in reading) return `unknown (${reading.unknown})`;
  return `converted: ${listed(reading.converted)}; unconverted: ${listed(reading.unconverted)}`;
}
