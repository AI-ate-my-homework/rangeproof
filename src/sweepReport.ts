// The range part of the morning report: declared range, proven range, gaps and per-pass counts, from stored facts.
import { newestFirst } from "./crew/scout.ts";
import { type BaselineFact, type SweepInput, sweptResult, type SweepStatus } from "./crew/sweep.ts";
import { satisfies } from "./semver.ts";
import type { Facts, Job, JobKind } from "./store/facts.ts";
import type { Target } from "./targets.ts";

interface Row {
  version: string;
  status: SweepStatus | "untested";
  /** Set for a release that failed alone and was run again. */
  rerun?: SweepStatus;
  note: string;
}

/** More versions than this are summed up, and listed in full only in the details. */
const LISTED = 6;

const oneLine = (text: string): string => text.replace(/\s+/g, " ").replaceAll("|", "\\|").slice(0, 200);

export const sweepsOf = (facts: Facts, target: string, kind: JobKind = "sweep"): Job<SweepInput>[] =>
  facts.jobs<SweepInput>().filter((job) => job.kind === kind && job.target === target);

/** Oldest first. A release without a stored result is untested, never passing. */
function rows(facts: Facts, job: Job<SweepInput>): Row[] {
  return job.input.releases
    .map(({ version }): Row => {
      const swept = sweptResult({ facts }, job.id, version);
      if (!swept) return { version, status: "untested", note: "" };
      const { final, rerun } = swept;
      return { version, status: final.status, note: final.note, rerun: rerun?.status };
    })
    .reverse();
}

const oldestFirst = (entries: Row[]): Row[] => [...entries].sort((a, b) => newestFirst(b.version, a.version));

/**
 * Both passes, oldest first. A patch release that was not reached is not evidence either way, so it neither
 * extends nor breaks a run; it is counted as untested wherever it lies.
 */
function merged(first: Row[], patches: Row[]): Row[] {
  const tested = patches.filter((row) => row.status !== "untested");
  return tested.length === 0 ? first : oldestFirst([...first, ...tested]);
}

/** The longest unbroken run of passing releases; the newest of equally long ones. */
export function provenRun(entries: Pick<Row, "version" | "status">[]): string[] {
  let best: string[] = [];
  let current: string[] = [];
  for (const { version, status } of entries) {
    current = status === "pass" ? [...current, version] : [];
    if (current.length >= best.length && current.length > 0) best = current;
  }
  return best;
}

const minorOf = (version: string): string => version.split(".").slice(0, 2).join(".");

/** The whole of the top minor, unless a newer patch of it did not pass. */
function upperBound(top: string, entries: Row[]): string {
  const next = entries[entries.findIndex((row) => row.version === top) + 1];
  if (next && minorOf(next.version) === minorOf(top)) return `<=${top}`;
  const [major, minor] = top.split(".").map(Number);
  return `<${major}.${minor! + 1}.0`;
}

/** Only for a human, and only when the run holds a release the declared range does not accept. */
function suggestion(entries: Row[], declared: string | null, patched: boolean): string[] {
  const run = provenRun(entries);
  if (run.length === 0 || declared === null) return [];
  if (run.every((version) => satisfies(version, declared) !== false)) return [];
  const basis = patched
    ? "Every tested release in it passed."
    : "Every tested release in it passed; only the latest patch of each minor was tested.";
  const range = `>=${run[0]} ${upperBound(run.at(-1)!, entries)}`;
  return [`  - Suggestion for a human, nothing was changed: peer range \`${range}\`. ${basis}`];
}

const STATUSES = ["fail", "tooling", "install-failure", "untested"] as const;

/** Versions by status; a long list is shortened here and written out in `details`. */
function gaps(name: string, entries: Row[], details: string[]): string {
  const listed = STATUSES.flatMap((status) => {
    const versions = entries.filter((row) => row.status === status).map((row) => row.version);
    if (versions.length === 0) return [];
    if (versions.length <= LISTED) return [`${status}: ${versions.join(", ")}`];
    details.push("", `${name} ${status}: ${versions.join(", ")}`);
    return [`${status}: ${versions.length} releases (${versions[0]} … ${versions.at(-1)})`];
  });
  return listed.join("; ") || "none";
}

function findings(entries: Row[]): string[] {
  return entries.flatMap(({ version, rerun, note }) => {
    if (rerun === undefined) return [];
    if (rerun === "pass") return [`  - Flaky: ${version} failed where its neighbours pass, then passed on the rerun.`];
    return [`  - Finding: ${version} is ${rerun} where its neighbours pass, also on the rerun: ${oneLine(note)}`];
  });
}

function passLine(label: string, job: Job, entries: Row[]): string {
  const count = (...statuses: Row["status"][]) => entries.filter((row) => statuses.includes(row.status)).length;
  const ended = job.status === "queued" ? "unfinished" : `${job.status}: ${oneLine(job.reason)}`;
  const state = job.status === "done" ? "" : ` (${ended})`;
  return (
    `- ${label}: ${entries.length} listed, ${count("pass", "fail", "tooling")} tested, ${count("pass")} passed, ` +
    `${count("fail")} failed, ${count("tooling")} tooling, ${count("install-failure")} not installed, ` +
    `${count("untested")} untested${state}.`
  );
}

function queueErrors(facts: Facts, target: string): string[] {
  return ([["sweep", "sweep"], ["patch", "patch sweep"]] as const).flatMap(([key, name]) => {
    const error = facts.get<{ error: string | null }>(key, target)?.error;
    return error ? [`- The last attempt to queue a ${name} for ${target} failed: ${oneLine(error)}`] : [];
  });
}

function targetSection(facts: Facts, target: Target, job: Job<SweepInput>, details: string[]): string[] {
  const first = rows(facts, job);
  const patchJob = sweepsOf(facts, target.name, "patch").find((patch) => patch.input.base === job.input.base);
  const patches = patchJob ? rows(facts, patchJob) : [];
  const all = oldestFirst([...first, ...patches]);
  const entries = merged(first, patches);
  const declared = facts.get<BaselineFact>(job.id, "baseline")?.declared ?? null;
  const run = provenRun(entries);
  const proven = run.length ? `${run[0]} to ${run.at(-1)}` : "none";
  const range = declared === null ? "unknown" : `\`${oneLine(declared)}\``;
  const missed = gaps(target.name, patchJob ? all : first, details);
  details.push(
    "",
    `${target.name}, ${target.peerName} on base \`${job.input.base}\`:`,
    passLine("First pass, latest patch per minor", job, first),
    patchJob ? passLine("Patch pass, the other releases", patchJob, patches) : "- Patch pass: not run.",
  );
  const unfinished = job.status === "done" ? "" : ` · sweep ${job.status === "queued" ? "unfinished" : job.status}`;
  return [
    `- **${target.name}**: Proven range: ${proven} · Declared range: ${range} · Gaps: ${missed}${unfinished}`,
    ...findings(all),
    ...suggestion(entries, declared, patches.some((row) => row.status !== "untested")),
    ...queueErrors(facts, target.name),
  ];
}

export function sweepSection(facts: Facts, targets: Target[], details: string[] = []): string[] {
  const lines: string[] = [];
  const unswept: string[] = [];
  for (const target of targets) {
    const job = sweepsOf(facts, target.name).at(-1);
    if (job) lines.push(...targetSection(facts, target, job, details));
    else unswept.push(target.name);
  }
  if (lines.length > 0) lines.unshift("Measured on each fork's base commit (see Details); a fix not merged into it is not part of it.", "");
  if (unswept.length > 0) {
    lines.push(`- Not swept, so the range is unknown: ${unswept.join(", ")}.`);
    lines.push(...unswept.flatMap((name) => queueErrors(facts, name)));
  }
  return lines;
}
