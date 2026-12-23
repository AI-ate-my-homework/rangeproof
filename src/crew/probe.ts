// A probe job: test the base commit on baseline and new versions, then queue one fix job per cause.
import { join } from "node:path";
import { type Cause, classify, type Classification, type VersionRun } from "../classify.ts";
import type { Job } from "../store/facts.ts";
import type { Target } from "../targets.ts";
import { type Crew, shortHash, targetOf } from "./context.ts";
import { ensureSnapshot, forkHead, listSourceFiles } from "./repo.ts";
import { describeRun, runGrid } from "./runner.ts";
import type { ProbeInput } from "./scout.ts";
import { runThread, type StepValue } from "./steps.ts";

export interface FixInput extends ProbeInput {
  /** Number of places in the source; smaller jobs run first. */
  size: number;
  cause: Cause;
  causeKey: string;
  probeId: string;
}

export interface GridFact {
  summary: string;
  runs: VersionRun[];
  flaky: string[];
  /** The package's own source files at the tested commit, for tracing a break to a rule. */
  sourceFiles: string[];
}

/** A bare major such as "10" already installs the newest 10.x, so that release is not tested twice. */
export function newVersionsOf(target: Target, version: string, exact = false): string[] {
  const covered = !exact && target.newVersions.includes(version.split(".")[0]!);
  const versions = covered ? target.newVersions : [...target.newVersions, version];
  return [...new Set(versions.filter((entry) => !target.baselineVersions.includes(entry)))];
}

async function grid(crew: Crew, job: Job<ProbeInput>, label: string, versions: string[]): Promise<StepValue> {
  const target = targetOf(crew, job.target);
  const source = await ensureSnapshot(crew, target, job.input.base);
  const { runs, flaky } = await runGrid(target, source, join(crew.runDir, "work", job.id, label), versions);
  return { summary: runs.map(describeRun).join("; "), runs, flaky, sourceFiles: listSourceFiles(source) } as GridFact;
}

/** "lib/a.js:3 (2 failures)", for every place of a cause. */
export const describeSites = ({ sites }: Cause): string[] =>
  sites.map(({ file, line, count }) => `${file}:${line} (${count} failure${count === 1 ? "" : "s"})`);

/**
 * One fix job per API, target and base. A cause already skipped or parked tonight is not tried again
 * just because the base moved.
 */
function queueCause(crew: Crew, job: Pick<Job<ProbeInput>, "id" | "target" | "input">, cause: Cause): void {
  const causeKey = shortHash(cause.api);
  const { version, base, exact } = job.input;
  const given = crew.facts.jobs<FixInput>().find(
    (other) =>
      other.kind === "fix" && other.target === job.target && other.input.causeKey === causeKey &&
      (other.status === "skipped" || other.status === "parked" || (other.status === "queued" && other.input.base === base)),
  );
  if (given) return crew.log("runner", job.id, `cause already ${given.status} as ${given.id}`);
  const id = `${job.target}-${version.replace(/[^A-Za-z0-9]/g, "_")}-${base.slice(0, 8)}-${causeKey}`;
  // `size` orders the queue: a cause with few places is the likelier and cheaper success.
  const input: FixInput = { version, base, exact, cause, causeKey, probeId: job.id, size: cause.sites.length };
  if (crew.facts.add({ id, kind: "fix", target: job.target, input })) {
    crew.log("runner", id, `queued: ${cause.api} at ${describeSites(cause).join(", ")}`);
  }
}

/**
 * After a merge, `runs` (the accepted fix's verification) measures the new base: what still fails there
 * is recorded under the merged job and queued as follow-up fix jobs.
 */
export function queueFollowUps(crew: Crew, job: Job<ProbeInput>, runs: VersionRun[], sourceFiles: string[], base: string): string {
  const { baselineVersions } = targetOf(crew, job.target);
  const grids = {
    baseline: runs.filter((run) => baselineVersions.includes(run.version)),
    newer: runs.filter((run) => !baselineVersions.includes(run.version)),
  };
  for (const [key, part] of Object.entries(grids)) {
    const fact: GridFact = { summary: part.map(describeRun).join("; "), runs: part, flaky: [], sourceFiles };
    crew.facts.set(job.id, key, fact);
  }
  const result = classify(grids.baseline, grids.newer, sourceFiles);
  crew.facts.set(job.id, "followUp", result);
  if (result.kind === "unknown") return `what remains is unknown: ${result.reason}`;
  const input = { version: job.input.version, base, exact: job.input.exact };
  for (const cause of result.causes) queueCause(crew, { id: job.id, target: job.target, input }, cause);
  return `${result.causes.length} source cause(s) remain`;
}

function settle(crew: Crew, job: Job<ProbeInput>): StepValue {
  const before = crew.facts.get<GridFact>(job.id, "baseline")!.runs;
  const { runs: newer, sourceFiles } = crew.facts.get<GridFact>(job.id, "newer")!;
  const result: Classification = classify(before, newer, sourceFiles);
  if (result.kind === "unknown") {
    crew.facts.end(job.id, "parked", `unknown: ${result.reason}`);
    return { summary: `unknown: ${result.reason}`, ...result };
  }
  for (const cause of result.causes) queueCause(crew, job, cause);
  const dirty = result.versions.filter((entry) => entry.status !== "clean");
  const summary = `${result.causes.length} source cause(s), ${dirty.length} version(s) not clean`;
  if (dirty.length > 0 && result.causes.length === 0) {
    const statuses = dirty.map((entry) => `${entry.version} ${entry.status}`).join(", ");
    crew.facts.end(job.id, "parked", `no source-level cause to fix: ${statuses}`);
  }
  return { summary, ...result };
}

export async function runProbe(crew: Crew, job: Job<ProbeInput>): Promise<void> {
  const target = targetOf(crew, job.target);
  if ((await forkHead(crew, target)) !== job.input.base) {
    crew.facts.end(job.id, "superseded", "the fork base moved");
    return;
  }
  await runThread(crew, job, [
    { agent: "runner", name: "baseline", run: () => grid(crew, job, "baseline", target.baselineVersions) },
    { agent: "runner", name: "newer", run: () => grid(crew, job, "newer", newVersionsOf(target, job.input.version, job.input.exact)) },
    { agent: "runner", name: "classify", run: () => settle(crew, job) },
  ]);
  crew.facts.end(job.id, "done", "tested");
}
