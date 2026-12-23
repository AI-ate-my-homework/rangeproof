// The pull request body, written only from stored facts; what was not stored is said to be unknown.
import { describeCounts } from "../adapter.ts";
import type { VersionRun } from "../classify.ts";
import type { Job } from "../store/facts.ts";
import type { Target } from "../targets.ts";
import type { Crew } from "./context.ts";
import { describeSites, type FixInput, type GridFact } from "./probe.ts";
import { describeRun } from "./runner.ts";

/** Third-party text as one inert code span. */
const quoted = (text: string): string => `\`${text.replace(/\s+/g, " ").replaceAll("`", "'").slice(0, 400)}\``;

function cell(runs: VersionRun[], version: string): string {
  const run = runs.find((entry) => entry.version === version);
  return run ? describeRun(run).slice(version.length + 2) : "not tested";
}

function grid(peer: string, before: VersionRun[], after: VersionRun[]): string[] {
  const versions = [...new Set([...before, ...after].map((run) => run.version))];
  if (versions.length === 0) return ["Unknown: no test run is stored."];
  const rows = versions.map((version) => `| ${peer} ${version} | ${cell(before, version)} | ${cell(after, version)} |`);
  return ["| version | before | after |", "| --- | --- | --- |", ...rows];
}

function adapterLines(peer: string, when: string, runs: VersionRun[]): string[] {
  return runs.flatMap(({ version, adapter }) =>
    adapter ? [`- ${peer} ${version}, ${when} the fix: ${quoted(describeCounts(adapter))}`] : [],
  );
}

/** The models that served every fix run up to this round, as Tirion reported them. Round 0 is adopted work. */
function author({ facts }: Crew, id: string, round: number): string {
  if (round === 0) {
    const sha = facts.get<{ sha: string }>(id, "commit-0")?.sha ?? "unknown";
    return `Adopted from an earlier night: commit ${sha} was not written in this run, which only verified it again. Its author is not stored in this run.`;
  }
  const served = [1, 2]
    .slice(0, round)
    .flatMap((n) => facts.get<{ servedModels?: string[] }>(id, `fix-${n}`)?.servedModels ?? []);
  const models = [...new Set(served)];
  return models.length > 0 ? `Fix written by Tirion with ${models.join(", ")}.` : "Fix author: unknown, no record is stored.";
}

export function pullBody(crew: Crew, job: Job<FixInput>, target: Target, round: number): string {
  const { cause, version, probeId } = job.input;
  const before = ["baseline", "newer"].flatMap((key) => crew.facts.get<GridFact>(probeId, key)?.runs ?? []);
  const after = crew.facts.get<{ after?: VersionRun[] }>(job.id, `verify-${round}`)?.after ?? [];
  const converted = [...adapterLines(target.peerName, "before", before), ...adapterLines(target.peerName, "after", after)];
  return [
    `RangeProof job ${job.id}, run id \`${crew.config.runId}\`.`,
    "",
    `Failure on ${target.peerName} ${version}: ${quoted(cause.api)}: ${quoted(cause.message)}.`,
    author(crew, job.id, round),
    "",
    "## Places",
    ...describeSites(cause).map((place) => `- ${quoted(place)}`),
    "",
    "## Version grid",
    ...grid(target.peerName, before, after),
    "",
    "## Test adapter conversion counts",
    ...(converted.length > 0 ? converted : ["No stored run used the test adapter."]),
    "",
    "Merged only if the SonarQube gate passes this exact commit.",
  ].join("\n");
}
