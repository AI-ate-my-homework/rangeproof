// A probe job: test the base commit on baseline and new versions, then queue one fix job per cause.
import { join } from "node:path";
import { type Cause, classify, type Classification, type VersionRun } from "../classify.ts";
import type { Job } from "../store/facts.ts";
import type { Target } from "../targets.ts";
import { type Crew, shortHash, targetOf } from "./context.ts";
import { ensureSnapshot, forkHead } from "./repo.ts";
import { describeRun, runGrid } from "./runner.ts";
import type { ProbeInput } from "./scout.ts";
import { runThread, type StepValue } from "./steps.ts";

export interface FixInput extends ProbeInput {
  cause: Cause;
  causeKey: string;
  probeId: string;
}

export interface GridFact {
  summary: string;
  runs: VersionRun[];
  flaky: string[];
}

export const newVersionsOf = (target: Target, version: string): string[] => [
  ...new Set([...target.newVersions, version].filter((entry) => !target.baselineVersions.includes(entry))),
];

async function grid(crew: Crew, job: Job<ProbeInput>, label: string, versions: string[]): Promise<StepValue> {
  const target = targetOf(crew, job.target);
  const source = await ensureSnapshot(crew, target, job.input.base);
  const { runs, flaky } = await runGrid(target, source, join(crew.runDir, "work", job.id, label), versions);
  return { summary: runs.map(describeRun).join("; "), runs, flaky } as GridFact;
}

/** A cause already skipped or parked tonight is not tried again just because the base moved. */
function queueCause(crew: Crew, job: Job<ProbeInput>, cause: Cause): void {
  const causeKey = shortHash(JSON.stringify([cause.message, cause.frame.file]));
  const { version, base } = job.input;
  const given = crew.facts.jobs<FixInput>().find(
    (other) =>
      other.kind === "fix" && other.target === job.target && other.input.causeKey === causeKey &&
      other.input.version === version && (other.status === "skipped" || other.status === "parked"),
  );
  if (given) return crew.log("runner", job.id, `cause already ${given.status} as ${given.id}`);
  const id = `${job.target}-${version.replace(/[^A-Za-z0-9]/g, "_")}-${base.slice(0, 8)}-${causeKey}`;
  const input: FixInput = { version, base, cause, causeKey, probeId: job.id };
  if (crew.facts.add({ id, kind: "fix", target: job.target, input })) {
    crew.log("runner", id, `queued: ${cause.message} at ${cause.frame.file}:${cause.frame.line}`);
  }
}

function settle(crew: Crew, job: Job<ProbeInput>): StepValue {
  const before = crew.facts.get<GridFact>(job.id, "baseline")!.runs;
  const newer = crew.facts.get<GridFact>(job.id, "newer")!.runs;
  const result: Classification = classify(before, newer);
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
    { agent: "runner", name: "newer", run: () => grid(crew, job, "newer", newVersionsOf(target, job.input.version)) },
    { agent: "runner", name: "classify", run: () => settle(crew, job) },
  ]);
  crew.facts.end(job.id, "done", "tested");
}
