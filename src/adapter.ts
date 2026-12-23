// Puts shim/rule-tester-adapter.cjs into a throwaway copy of a target and reads back what it converted.
import { copyFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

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

/**
 * Copies the shim into `tree`, removes any old counts, and returns the environment for the test run.
 * Whatever the package had under these names is removed, never written through.
 */
export function prepareAdapter(tree: string): Record<string, string> {
  const root = realpathSync(tree);
  const folder = join(root, ADAPTER_FOLDER);
  const counts = join(root, COUNTS_FILE);
  for (const path of [folder, counts, `${counts}.lock`, `${counts}.tmp`]) rmSync(path, { recursive: true, force: true });
  mkdirSync(folder);
  for (const file of SHIM_FILES) copyFileSync(join(SHIM_DIR, file), join(folder, file));
  return {
    NODE_OPTIONS: `--require "${join(folder, SHIM_FILES[0]!)}"`,
    RANGEPROOF_ADAPTER_COUNTS: counts,
  };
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
