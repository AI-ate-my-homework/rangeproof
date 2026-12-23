// npm run report -- --run-id X: the morning report, from the stored facts and the run log only.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { type AdapterReading, describeCounts } from "./adapter.ts";
import type { VersionClassification, VersionRun } from "./classify.ts";
import type { Adoption } from "./crew/adopt.ts";
import type { Rejection } from "./crew/fix.ts";
import type { FixInput, GridFact } from "./crew/probe.ts";
import { describeRun } from "./crew/runner.ts";
import type { ProbeInput } from "./crew/scout.ts";
import { runOnce } from "./crew/steps.ts";
import { type SweepInput, sweptResult } from "./crew/sweep.ts";
import { detailsBlock, section } from "./reportSection.ts";
import { sweepSection } from "./sweepReport.ts";
import { createBudget } from "./budget.ts";
import { safeId } from "./log.ts";
import { allowedPath } from "./paths.ts";
import { type Facts, type Job, openFacts } from "./store/facts.ts";
import { loadTargets, type Target } from "./targets.ts";

export interface ReportInput {
  runId: string;
  facts: Facts;
  log: string[];
  targets: Target[];
  /** Tirion runs reserved and their estimated cost; unknown costs are counted at the reserve. */
  spent: { runs: number; usd: number };
  sonarBaseUrl: string;
}

const oneLine = (text: string, max = 400): string => text.replace(/\s+/g, " ").replaceAll("|", "\\|").slice(0, max);

const fixJobs = ({ facts }: ReportInput) => facts.jobs<FixInput>().filter((job) => job.kind === "fix");
const probeJobs = ({ facts }: ReportInput) => facts.jobs<ProbeInput>().filter((job) => job.kind === "probe");
const launches = ({ log }: ReportInput) => log.filter((line) => line.includes(" tirion launched ")).length;

/** What an earlier night left for this job, if the run found usable work. */
function adoption({ facts }: ReportInput, { id }: Job): { used: boolean; text: string } | undefined {
  const head = facts.get<Adoption>(id, "adopt")?.head;
  if (!head) return undefined;
  const what = `commit \`${head.sha}\` on \`${head.name}\``;
  const rejected = facts.get<Rejection>(id, "rejected-0");
  if (rejected) {
    return { used: false, text: `An earlier night's ${what} was rejected and not used: ${oneLine(rejected.reasons.join("; "), 200)}` };
  }
  return { used: true, text: `Adopted from an earlier night: ${what} is not this run's fix.` };
}

function verdict(input: ReportInput): string {
  const jobs = fixJobs(input);
  const count = (status: string) => jobs.filter((job) => job.status === status).length;
  const [merged, parked, skipped, open] = [count("merged"), count("parked"), count("skipped"), count("queued")];
  const stuck = input.facts.jobs().filter((job) => job.kind === "probe" && job.status === "parked").length;
  const untested = input.targets.filter((target) => !wasTested(input, target.name)).length;
  const adopted = jobs.filter((job) => job.status === "merged" && adoption(input, job)?.used).length;
  const earlier = adopted > 0 ? ` (${adopted} adopted from an earlier night, not fixed in this run)` : "";
  let mood = "Nothing was merged, and nothing is claimed.";
  if (merged > 0) mood = parked + open + stuck > 0 ? "A mixed night." : "The crew may be thanked.";
  return `**Verdict:** ${merged} fix(es) merged${earlier}, ${parked} parked, ${skipped} skipped, ${open} unfinished, ${stuck} probe(s) stuck, ${untested} target(s) never tested. ${mood}`;
}

function gridOf(input: ReportInput, probe: Job<ProbeInput>): Map<string, string> {
  const runs = ["baseline", "newer"].flatMap((key) => input.facts.get<GridFact>(probe.id, key)?.runs ?? []);
  return new Map(runs.map((run) => [run.version, describeRun(run).slice(run.version.length + 2)]));
}

/** Before: the first probe of a target. After: the last probe of a later base, if one was measured. */
function grid(input: ReportInput): string[] {
  const rows = input.targets.flatMap((target) => {
    const probes = probeJobs(input).filter((job) => job.target === target.name && gridOf(input, job).size > 0);
    const first = probes[0];
    if (!first) return [];
    const later = probes.filter((probe) => probe.input.base !== first.input.base).at(-1);
    const after = later ? gridOf(input, later) : undefined;
    return [...gridOf(input, first)].map(
      ([version, before]) => `| ${target.name} | ${target.peerName} ${version} | ${before} | ${after?.get(version) ?? "not re-measured"} |`,
    );
  });
  if (rows.length === 0) return ["- No probe stored a test run: before and after are unknown."];
  return ["| target | version | before | after |", "| --- | --- | --- | --- |", ...rows];
}

/** A job's pull request: this night's if it opened one, else the adopted one. */
const pullOf = ({ facts }: ReportInput, { id }: Job) =>
  [1, 2, 0].map((round) => facts.get<{ number: number; url: string }>(id, `pr-${round}`)).find(Boolean);

function gateLink(input: ReportInput, job: Job<FixInput>): string {
  const key = input.targets.find((target) => target.name === job.target)?.sonarProjectKey;
  const pull = pullOf(input, job);
  if (!key || !pull) return "no gate";
  return `${input.sonarBaseUrl}/dashboard?id=${encodeURIComponent(key)}&pullRequest=${pull.number}`;
}

function fixes(input: ReportInput): string[] {
  const lines = fixJobs(input).flatMap((job) => {
    const pull = pullOf(input, job);
    const earlier = adoption(input, job);
    const note = earlier ? ` ${earlier.text}` : "";
    if (!pull) return earlier ? [`- \`${job.id}\`: no pull request in this run.${note}`] : [];
    const state = job.status === "merged" ? "merged" : `NOT merged (${job.status === "queued" ? "unfinished" : job.status})`;
    return [`- \`${job.id}\`: ${state}. Pull request: ${pull.url}. Gate: ${gateLink(input, job)}${note}`];
  });
  return lines.length ? lines : ["- No pull request was opened."];
}

type Tested = Pick<VersionRun, "version" | "adapter" | "pins">;

/** What a sweep stored about each release it tested. */
function sweptOf({ facts }: ReportInput, job: Job): Tested[] {
  if (job.kind !== "sweep" && job.kind !== "patch") return [];
  return (job.input as SweepInput).releases.flatMap(({ version }) => sweptResult({ facts }, job.id, version)?.final ?? []);
}

/** Every test run a job stored. */
const runsOf = (input: ReportInput, job: Job): Tested[] => [
  ...["baseline", "newer"].flatMap((key) => input.facts.get<GridFact>(job.id, key)?.runs ?? []),
  ...[0, 1, 2].flatMap((round) => input.facts.get<{ after?: VersionRun[] }>(job.id, `verify-${round}`)?.after ?? []),
  ...sweptOf(input, job),
];

const targetRuns = (input: ReportInput, target: string): Tested[] =>
  input.facts.jobs().filter((job) => job.target === target).flatMap((job) => runsOf(input, job));

const wasTested = (input: ReportInput, target: string): boolean => targetRuns(input, target).length > 0;

interface Reading {
  version: string;
  adapter: AdapterReading;
}

const isUnconverted = ({ adapter }: Reading): boolean =>
  "unknown" in adapter || Object.values(adapter.unconverted).some((count) => count > 0);

/** A version is run many times (before, after, sweeps), so it counts once, at its largest run. */
function conversions(readings: Reading[]): string {
  const largest = new Map<string, number>();
  for (const { version, adapter } of readings) {
    for (const [kind, count] of Object.entries("unknown" in adapter ? {} : adapter.converted)) {
      const key = JSON.stringify([kind, version]);
      largest.set(key, Math.max(count, largest.get(key) ?? 0));
    }
  }
  const sums = new Map<string, number>();
  for (const [key, count] of largest) {
    const [kind] = JSON.parse(key) as [string];
    sums.set(kind, (sums.get(kind) ?? 0) + count);
  }
  return [...sums].map(([kind, count]) => `${kind} ${count}`).join(", ") || "none";
}

function adapterSummary(target: string, readings: Reading[]): string[] {
  const versions = new Set(readings.map((reading) => reading.version)).size;
  const apart = readings.filter(isUnconverted).map(
    ({ version, adapter }) => `  - ${target} ${version}: ${oneLine(describeCounts(adapter))}`,
  );
  const rest = apart.length ? "unconverted or unknown, listed below" : "nothing unconverted";
  return [`- ${target}: ${versions} version(s), converted: ${conversions(readings)}; ${rest}.`, ...new Set(apart)];
}

/** The test adapter rewrites test-case data, so each target it was used on says what it changed. */
function adapterLines(input: ReportInput): string[] {
  const lines = [...new Set(input.facts.jobs().map((job) => job.target))].flatMap((target) => {
    const readings = targetRuns(input, target).flatMap(({ version, adapter }) => (adapter ? [{ version, adapter }] : []));
    return readings.length ? adapterSummary(target, readings) : [];
  });
  return lines.length ? lines : ["- No run used the test adapter."];
}

/** Packages that one peer version was tested with and the others were not. */
function pinLines(input: ReportInput): string[] {
  const lines = input.facts.jobs().flatMap((job) =>
    runsOf(input, job).flatMap(({ version, pins }) =>
      pins ? [`- ${job.target} ${version}: pinned ${oneLine(pins.join(" "))}`] : [],
    ),
  );
  return [...new Set(lines)];
}

/** A probe's classification, or what a merged fix job found still failing. */
function otherFailures(input: ReportInput, probe: Job): string[] {
  const key = probe.kind === "probe" ? "classify" : "followUp";
  const versions = input.facts.get<{ versions?: VersionClassification[] }>(probe.id, key)?.versions ?? [];
  const flaky = ["baseline", "newer"].flatMap((key) => input.facts.get<GridFact>(probe.id, key)?.flaky ?? []);
  return [
    ...versions.flatMap(({ version, failures }) => {
      const other = failures.filter((failure) => failure.category !== "source-break");
      if (other.length === 0) return [];
      const first = oneLine(`${other[0]!.category}: ${other[0]!.message}`, 200);
      return [`- ${probe.target} ${version}: ${other.length} failure(s) not attributed to the source, first: ${first}`];
    }),
    ...(flaky.length ? [`- ${probe.target}: ${flaky.length} flaky result(s) dropped after a rerun: ${oneLine(flaky.join("; "), 200)}`] : []),
  ];
}

const PROBLEMS = ["parked", "skipped", "queued"];

function jobLine(input: ReportInput, job: Job): string {
  const tried = [0, 1, 2].flatMap((round) => input.facts.get<Rejection>(job.id, `rejected-${round}`)?.reasons ?? []);
  const [state, why] = job.status === "queued" ? ["unfinished", "not finished when the night ended"] : [job.status, job.reason];
  const rejections = tried.length ? ` (rejections: ${oneLine(tried.join("; "))})` : "";
  return `- \`${job.id}\` ${state}: ${oneLine(why)}${rejections}`;
}

/** A job replaced because the base moved is not a failure, so those are only counted up front. */
function superseded(input: ReportInput, details: string[]): string[] {
  const jobs = input.facts.jobs().filter((job) => job.status === "superseded");
  if (jobs.length === 0) return [];
  details.push("", "### Superseded", ...jobs.map((job) => jobLine(input, job)));
  return [`- ${jobs.length} job(s) superseded because the fork base moved; listed in Details.`];
}

function problems(input: ReportInput, details: string[]): string[] {
  const scoutErrors = input.targets.flatMap((target) => {
    const error = input.facts.get<{ error: string | null }>("scout", target.name)?.error;
    return error ? [`- ${target.name}: Scout could not look it up: ${oneLine(error)}`] : [];
  });
  const jobs = PROBLEMS.flatMap((status) => input.facts.jobs().filter((job) => job.status === status));
  const lines = [
    ...scoutErrors,
    ...jobs.map((job) => jobLine(input, job)),
    ...input.facts.jobs().flatMap((job) => otherFailures(input, job)),
    ...superseded(input, details),
  ];
  return lines.length ? lines : ["- Nothing was recorded as failed, refused or skipped."];
}

const stamp = (line: string): number => Date.parse(line.split(" ")[0]!);
const minutes = (ms: number): string => `${(ms / 60_000).toFixed(1)} min`;

const timeOf = (line: string): string => line.split(" ")[0]!;

/** The longest time between a start or resume and the last line before the next one. */
export function longestStretch(log: string[]): string {
  const starts = log.flatMap((line, index) => (index === 0 || line.includes(" night - resume:") ? [index] : []));
  const stretches = starts.map((start, at) => ({ from: log[start]!, to: log[(starts[at + 1] ?? log.length) - 1]! }));
  const length = ({ from, to }: { from: string; to: string }) => stamp(to) - stamp(from);
  const best = stretches.reduce<(typeof stretches)[number] | null>(
    (longest, stretch) => (longest === null || length(stretch) > length(longest) ? stretch : longest),
    null,
  );
  if (best === null) return "- Longest untouched stretch: unknown, there is no run log.";
  return `- Longest untouched stretch: ${minutes(length(best))}, ${timeOf(best.from)} to ${timeOf(best.to)}.`;
}

function interruptions({ log }: ReportInput): string[] {
  if (log.length === 0) return ["- Unknown: there is no run log."];
  const lines = [longestStretch(log), `- Started ${timeOf(log[0]!)}.`];
  log.forEach((line, index) => {
    if (!line.includes(" night - resume:")) return;
    const before = log[index - 1]!;
    const how = before.includes(" night - stop:") ? "stopped" : "killed without a stop line";
    lines.push(`- ${how}; last logged ${timeOf(before)}, resumed ${timeOf(line)} (${minutes(stamp(line) - stamp(before))} gap).`);
  });
  const waits = log.filter((line) => / waiting \d+s: /.test(line));
  if (waits.length) lines.push(`- ${waits.length} wait(s) for a rate limit or unreachable provider; last: ${oneLine(waits.at(-1)!, 200)}`);
  const errors = log.filter((line) => / error \d+\/\d+: /.test(line)).length;
  if (errors) lines.push(`- ${errors} unexpected job error(s); see the log.`);
  const last = log.at(-1)!;
  const ending = last.includes(" night - stop:") ? oneLine(last.slice(last.indexOf("stop:"))) : "no stop line: still running, or killed";
  lines.push(`- Last line ${timeOf(last)} (${ending}).`);
  return lines;
}

/** The one thing most worth a human's time, in a fixed order of urgency. */
function decision(input: ReportInput): string {
  const all = input.facts.jobs();
  const find = (pattern: RegExp) => all.find((job) => job.status === "parked" && pattern.test(job.reason));
  const misconfigured = find(/^configuration:/);
  if (misconfigured) return `Fix the Tirion worker configuration: \`${misconfigured.id}\` stopped on "${oneLine(misconfigured.reason, 200)}".`;
  const noGate = find(/has no SonarQube project/);
  if (noGate) return `Give the ${noGate.target} fork a SonarQube Cloud project, or nothing of it will ever be merged.`;
  const budget = find(/^budget:/);
  if (budget) return `Decide whether to raise the cap: \`${budget.id}\` stopped on "${oneLine(budget.reason)}".`;
  const parked = all.find((job) => job.status === "parked");
  if (parked) return `Look at \`${parked.id}\`: ${oneLine(parked.reason, 200)}`;
  const skipped = all.find((job) => job.status === "skipped");
  if (skipped) return `Confirm the skip of \`${skipped.id}\`: ${oneLine(skipped.reason, 200)}`;
  // Patch sweeps are spare-time work: one left unfinished needs nobody.
  if (all.some((job) => job.status === "queued" && job.kind !== "patch")) {
    return `Resume the night with --run-id ${input.runId}, or write off the unfinished jobs.`;
  }
  if (!input.targets.some((target) => wasTested(input, target.name))) {
    return "Find out why nothing was tested; the failures below and the log are the place to start.";
  }
  return "Nothing.";
}

function cost(input: ReportInput): string[] {
  const diagnoses = fixJobs(input).map((job) => input.facts.get<{ costUsd: number | null }>(job.id, "diagnose")).filter(Boolean);
  const known = diagnoses.reduce((sum, entry) => sum + (entry!.costUsd ?? 0), 0);
  const unknown = diagnoses.filter((entry) => entry!.costUsd === null).length;
  return [
    `- ${launches(input)} Tirion launch(es), about $${input.spent.usd.toFixed(2)} charged to the budget.`,
    `- Diagnoses: ${diagnoses.length}, $${known.toFixed(2)} as reported by claude${unknown ? `, ${unknown} of unknown cost` : ""}.`,
  ];
}

export function buildReport(input: ReportInput): string {
  const overrides = input.facts.get<string[]>("night", "overrides") ?? [];
  const warning = `**This run used substitute tools or endpoints, so it proves nothing about the real ones:** ${overrides.join(", ")}`;
  const details: string[] = [];
  const pins = pinLines(input);
  if (pins.length) details.push("", "### Pinned packages", ...pins);
  const body = [
    `# RangeProof morning report: ${input.runId}`,
    "",
    verdict(input),
    ...(overrides.length ? ["", warning] : []),
    "",
    "## Needs you",
    decision(input),
    "",
    "## Before and after",
    ...grid(input),
    "",
    "## Fixes",
    ...fixes(input),
    "",
    "## Proven range",
    ...sweepSection(input.facts, input.targets, details),
    ...section("Failed, refused, skipped or parked", problems(input, details), details),
    ...section("Interruptions", interruptions(input), details),
    "",
    "## Cost",
    ...cost(input),
    ...section("Test adapter", adapterLines(input), details),
  ];
  return [...body, ...detailsBlock(details), ""].join("\n");
}

/** The targets the night itself stored; the file is only for a run that stored none. */
export const runTargets = (facts: Facts, file: string): Target[] => facts.get<Target[]>("night", "targets") ?? loadTargets(file);

async function main(): Promise<void> {
  const text = (value: string) => ({ type: "string" as const, default: value });
  const { values } = parseArgs({
    options: { "run-id": { type: "string" }, "state-dir": text("state"), "log-dir": text("runs"), targets: text("targets.json") },
  });
  if (!values["run-id"]) throw new Error("usage: npm run report -- --run-id <id>");
  const runId = safeId(values["run-id"]);
  const runDir = join(allowedPath(values["state-dir"]), runId);
  const logDir = allowedPath(values["log-dir"]);
  const targetsFile = allowedPath(values.targets);
  if (!existsSync(join(runDir, "facts.db"))) throw new Error(`no stored facts for run ${runId} in ${runDir}`);
  const logFile = join(logDir, `${runId}.log`);
  const output = join(logDir, `${runId}-report.md`);
  await runOnce("reporter", async () => {
    const facts = openFacts(runDir);
    try {
      const spent = createBudget({ file: join(runDir, "budget.db"), night: runId, maxRuns: 0, maxUsd: 0, reserveUsdPerRun: 0 }).spentTonight();
      const log = existsSync(logFile) ? readFileSync(logFile, "utf8").split("\n").filter(Boolean) : [];
      const sonarBaseUrl = process.env.RANGEPROOF_SONAR_URL ?? "https://sonarcloud.io";
      writeFileSync(output, buildReport({ runId, facts, log, spent, sonarBaseUrl, targets: runTargets(facts, targetsFile) }));
    } finally {
      facts.close();
    }
  });
  console.log(output);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
