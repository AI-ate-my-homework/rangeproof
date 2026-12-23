// npm run report -- --run-id X: the morning report, from the stored facts and the run log only.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { describeCounts } from "./adapter.ts";
import type { VersionClassification, VersionRun } from "./classify.ts";
import type { Adoption } from "./crew/adopt.ts";
import type { Rejection } from "./crew/fix.ts";
import type { FixInput, GridFact } from "./crew/probe.ts";
import { describeRun } from "./crew/runner.ts";
import type { ProbeInput } from "./crew/scout.ts";
import { runOnce } from "./crew/steps.ts";
import { type SweepInput, sweptResult } from "./crew/sweep.ts";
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
  const untested = input.targets.filter((target) => !probeJobs(input).some((job) => job.target === target.name)).length;
  const adopted = jobs.filter((job) => job.status === "merged" && adoption(input, job)?.used).length;
  const earlier = adopted > 0 ? ` (${adopted} adopted from an earlier night, not fixed in this run)` : "";
  let mood = "Nothing was merged, and nothing is claimed.";
  if (merged > 0) mood = parked + open + stuck > 0 ? "A mixed night." : "The crew may be thanked.";
  return `**Verdict:** ${merged} fix(es) merged${earlier}, ${parked} parked, ${skipped} skipped, ${open} unfinished, ${stuck} probe(s) stuck, ${untested} target(s) never tested; ${launches(input)} Tirion launch(es), about $${input.spent.usd.toFixed(2)} charged to the budget. ${mood}`;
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
    if (!first) return [`| ${target.name} | - | unknown: never tested | unknown |`];
    const later = probes.filter((probe) => probe.input.base !== first.input.base).at(-1);
    const after = later ? gridOf(input, later) : undefined;
    return [...gridOf(input, first)].map(
      ([version, before]) => `| ${target.name} | ${target.peerName} ${version} | ${before} | ${after?.get(version) ?? "not re-measured"} |`,
    );
  });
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
  if (job.kind !== "sweep") return [];
  return (job.input as SweepInput).releases.flatMap(({ version }) => sweptResult({ facts }, job.id, version)?.final ?? []);
}

/** Every test run a job stored. */
const runsOf = (input: ReportInput, job: Job): Tested[] => [
  ...["baseline", "newer"].flatMap((key) => input.facts.get<GridFact>(job.id, key)?.runs ?? []),
  ...[0, 1, 2].flatMap((round) => input.facts.get<{ after?: VersionRun[] }>(job.id, `verify-${round}`)?.after ?? []),
  ...sweptOf(input, job),
];

/** The test adapter rewrites test-case data, so every run that used it says what it changed. */
function adapterLines(input: ReportInput): string[] {
  const lines = input.facts.jobs().flatMap((job) =>
    runsOf(input, job).flatMap(({ version, adapter }) =>
      adapter ? [`- ${job.target} ${version}: ${oneLine(describeCounts(adapter))}`] : [],
    ),
  );
  return lines.length ? [...new Set(lines)] : ["- No run used the test adapter."];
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

function problems(input: ReportInput): string[] {
  const scoutErrors = input.targets.flatMap((target) => {
    const error = input.facts.get<{ error: string | null }>("scout", target.name)?.error;
    return error ? [`- ${target.name}: Scout could not look it up: ${oneLine(error)}`] : [];
  });
  const jobs = input.facts.jobs().flatMap((job) => {
    if (["done", "merged"].includes(job.status)) return [];
    const tried = [0, 1, 2].flatMap((round) => input.facts.get<Rejection>(job.id, `rejected-${round}`)?.reasons ?? []);
    const why = job.status === "queued" ? "not finished when the night ended" : job.reason;
    return [`- \`${job.id}\` ${job.status === "queued" ? "unfinished" : job.status}: ${oneLine(why)}${tried.length ? ` (rejections: ${oneLine(tried.join("; "))})` : ""}`];
  });
  const lines = [...scoutErrors, ...jobs, ...input.facts.jobs().flatMap((job) => otherFailures(input, job))];
  return lines.length ? lines : ["- Nothing was recorded as failed, refused or skipped."];
}

const stamp = (line: string): number => Date.parse(line.split(" ")[0]!);
const minutes = (ms: number): string => `${(ms / 60_000).toFixed(1)} min`;

function interruptions({ log }: ReportInput): string[] {
  if (log.length === 0) return ["- Unknown: there is no run log."];
  const lines = [`- Started ${log[0]!.split(" ")[0]}.`];
  let from = log[0]!;
  log.forEach((line, index) => {
    if (!line.includes(" night - resume:")) return;
    const before = log[index - 1]!;
    const how = before.includes(" night - stop:") ? "stopped" : "killed without a stop line";
    lines.push(`- ${how}; last logged ${before.split(" ")[0]}, resumed ${line.split(" ")[0]} (${minutes(stamp(line) - stamp(before))} gap).`);
    from = line;
  });
  const waits = log.filter((line) => / waiting \d+s: /.test(line));
  if (waits.length) lines.push(`- ${waits.length} wait(s) for a rate limit or unreachable provider; last: ${oneLine(waits.at(-1)!, 200)}`);
  const errors = log.filter((line) => / error \d+\/\d+: /.test(line)).length;
  if (errors) lines.push(`- ${errors} unexpected job error(s); see the log.`);
  const last = log.at(-1)!;
  const ending = last.includes(" night - stop:") ? oneLine(last.slice(last.indexOf("stop:"))) : "no stop line: still running, or killed";
  lines.push(`- Final untouched stretch: ${minutes(stamp(last) - stamp(from))}, ${from.split(" ")[0]} to ${last.split(" ")[0]} (${ending}).`);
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
  if (all.some((job) => job.status === "queued")) return `Resume the night with --run-id ${input.runId}, or write off the unfinished jobs.`;
  if (probeJobs(input).length === 0) return "Find out why nothing was tested; the Scout entries above and the log are the place to start.";
  return "None. Enjoy the coffee.";
}

export function buildReport(input: ReportInput): string {
  const overrides = input.facts.get<string[]>("night", "overrides") ?? [];
  const diagnoses = fixJobs(input).map((job) => input.facts.get<{ costUsd: number | null }>(job.id, "diagnose")).filter(Boolean);
  const known = diagnoses.reduce((sum, entry) => sum + (entry!.costUsd ?? 0), 0);
  const unknown = diagnoses.filter((entry) => entry!.costUsd === null).length;
  return [
    `# RangeProof morning report: ${input.runId}`,
    "",
    verdict(input),
    ...(overrides.length ? ["", `**This run used substitute tools or endpoints, so it proves nothing about the real ones:** ${overrides.join(", ")}`] : []),
    "",
    `Diagnoses: ${diagnoses.length}, $${known.toFixed(2)} as reported by claude${unknown ? `, ${unknown} of unknown cost` : ""}.`,
    "",
    "## Version grid",
    ...grid(input),
    ...pinLines(input),
    "",
    "## Test adapter",
    ...adapterLines(input),
    "",
    "## Fixes",
    ...fixes(input),
    "",
    "## Range sweep",
    ...sweepSection(input.facts, input.targets),
    "## Failed, refused or skipped",
    ...problems(input),
    "",
    "## Interruptions",
    ...interruptions(input),
    "",
    "## The one decision needed",
    decision(input),
    "",
  ].join("\n");
}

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
      writeFileSync(output, buildReport({ runId, facts, log, spent, sonarBaseUrl, targets: loadTargets(targetsFile) }));
    } finally {
      facts.close();
    }
  });
  console.log(output);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
