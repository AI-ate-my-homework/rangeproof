// npm run probe -- --target X: tests and classifies one target and prints it. No Tirion, no claude, and
// nothing is written to GitHub: the fork is only listed, cloned and fetched.
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { describeCounts } from "./adapter.ts";
import { type Classification, classify, type VersionClassification, type VersionRun } from "./classify.ts";
import { describeSites } from "./crew/probe.ts";
import { type Checkouts, ensureSnapshot, forkHead, listSourceFiles } from "./crew/repo.ts";
import { describeRun, runGrid } from "./crew/runner.ts";
import { allowedPath, allowedTool } from "./paths.ts";
import { loadTargets, type Target } from "./targets.ts";

function gridLines(runs: VersionRun[]): string[] {
  return runs.flatMap((run) => [
    `  eslint ${describeRun(run)}`,
    ...(run.pins ? [`    pinned ${run.pins.join(" ")}`] : []),
    ...(run.adapter ? [`    adapter ${describeCounts(run.adapter)}`] : []),
  ]);
}

/** "3 source-break, 1 test-tooling", with the first message of each category that is not a cause. */
function versionLines({ version, status, failures, missing }: VersionClassification): string[] {
  const categories = [...new Set(failures.map((failure) => failure.category))];
  const counted = categories.map((category) => {
    const found = failures.filter((failure) => failure.category === category);
    const first = category === "source-break" ? "" : ` (first: ${found[0]!.message.replace(/\s+/g, " ").slice(0, 160)})`;
    return `    ${found.length} ${category}${first}`;
  });
  const vanished = missing.length > 0 ? [`    ${missing.length} baseline test(s) missing`] : [];
  return [`  eslint ${version}: ${status}`, ...counted, ...vanished];
}

export function describeClassification(result: Classification): string[] {
  if (result.kind === "unknown") return [`classification: unknown: ${result.reason}`];
  const causes = result.causes.map(
    (cause) => `  ${cause.count}x on ${cause.versions.join(", ")}: ${cause.api} at ${describeSites(cause).join(", ")}`,
  );
  return [
    `pre-existing baseline failures: ${result.preExisting.length}`,
    ...result.versions.flatMap(versionLines),
    `causes: ${causes.length}`,
    ...causes,
  ];
}

export async function probeTarget(checkouts: Checkouts, target: Target) {
  const base = await forkHead(checkouts, target);
  const source = await ensureSnapshot(checkouts, target, base);
  const versions = [...target.baselineVersions, ...target.newVersions];
  const { runs, flaky } = await runGrid(target, source, join(checkouts.runDir, "work", target.name), versions);
  const baseline = runs.filter((run) => target.baselineVersions.includes(run.version));
  const newer = runs.filter((run) => !target.baselineVersions.includes(run.version));
  return { base, runs, flaky, classification: classify(baseline, newer, listSourceFiles(source)) };
}

async function main(): Promise<void> {
  const text = (value: string) => ({ type: "string" as const, default: value });
  const { values } = parseArgs({
    options: { target: { type: "string" }, targets: text("targets.json"), "state-dir": text("state") },
  });
  const target = loadTargets(allowedPath(values.targets)).find((entry) => entry.name === values.target);
  if (!target) throw new Error(`usage: npm run probe -- --target <name>; no target ${values.target} in ${values.targets}`);
  const owner = process.env.RANGEPROOF_OWNER ?? target.forkRepo.split("/")[0]!;
  const runDir = join(allowedPath(values["state-dir"]), "probe", target.name);
  const result = await probeTarget({ runDir, config: { owner, gitBin: allowedTool("git", process.env.RANGEPROOF_GIT_BIN) } }, target);
  console.log([
    `${target.name}: ${target.forkRepo} at ${result.base}`,
    ...gridLines(result.runs),
    ...(result.flaky.length > 0 ? [`flaky results dropped: ${result.flaky.length}`] : []),
    ...describeClassification(result.classification),
  ].join("\n"));
  if (result.classification.kind === "unknown") process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
