// The range sweep part of the morning report: declared range, proven range and counts, from stored facts.
import { type BaselineFact, type SweepInput, sweptResult, type SweepStatus } from "./crew/sweep.ts";
import { satisfies } from "./semver.ts";
import type { Facts, Job } from "./store/facts.ts";
import type { Target } from "./targets.ts";

interface Row {
  version: string;
  status: SweepStatus | "untested";
  /** Set for a release that failed alone and was run again. */
  rerun?: SweepStatus;
  note: string;
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").replaceAll("|", "\\|").slice(0, 200);

export const sweepsOf = (facts: Facts, target: string): Job<SweepInput>[] =>
  facts.jobs<SweepInput>().filter((job) => job.kind === "sweep" && job.target === target);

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

/** Only for a human, and only when the run holds a release the declared range does not accept. */
function suggestion(run: string[], declared: string | null): string[] {
  if (run.length === 0 || declared === null) return [];
  if (run.every((version) => satisfies(version, declared) !== false)) return [];
  const [major, minor] = run.at(-1)!.split(".").map(Number);
  return [
    `- Suggestion for a human, nothing was changed: peer range \`>=${run[0]} <${major}.${minor! + 1}.0\`. ` +
      "Every tested release in it passed; only the latest patch of each minor was tested.",
  ];
}

function gaps(entries: Row[]): string {
  const statuses = ["fail", "tooling", "install-failure", "untested"] as const;
  const listed = statuses.flatMap((status) => {
    const versions = entries.filter((row) => row.status === status).map((row) => row.version);
    return versions.length ? [`${status}: ${versions.join(", ")}`] : [];
  });
  return listed.join("; ") || "none";
}

function findings(entries: Row[]): string[] {
  return entries.flatMap(({ version, rerun, note }) => {
    if (rerun === undefined) return [];
    if (rerun === "pass") return [`- Flaky: ${version} failed where its neighbours pass, then passed on the rerun.`];
    return [`- Finding: ${version} is ${rerun} where its neighbours pass, also on the rerun: ${oneLine(note)}`];
  });
}

function targetSection(facts: Facts, target: Target): string[] {
  const error = facts.get<{ error: string | null }>("sweep", target.name)?.error;
  const failed = error ? [`- The last attempt to queue a sweep failed: ${oneLine(error)}`] : [];
  const job = sweepsOf(facts, target.name).at(-1);
  if (!job) return [`### ${target.name}`, "- Not swept: the range is unknown.", ...failed];
  const entries = rows(facts, job);
  const declared = facts.get<BaselineFact>(job.id, "baseline")?.declared ?? null;
  const run = provenRun(entries);
  const count = (...statuses: Row["status"][]) => entries.filter((row) => statuses.includes(row.status)).length;
  const state = job.status === "done" ? "" : `, ${job.status === "queued" ? "unfinished" : `${job.status}: ${oneLine(job.reason)}`}`;
  return [
    `### ${target.name}`,
    `- Swept ${target.peerName} on base \`${job.input.base}\`${state}.`,
    `- Declared range: ${declared === null ? "unknown" : `\`${oneLine(declared)}\``}`,
    `- Proven range: ${run.length ? `${run[0]} to ${run.at(-1)}` : "none"}`,
    `- Releases: ${entries.length} listed, ${count("pass", "fail", "tooling")} tested, ${count("pass")} passed, ${count("fail")} failed, ` +
      `${count("tooling")} tooling, ${count("install-failure")} not installed, ${count("untested")} untested.`,
    `- Gaps: ${gaps(entries)}`,
    ...findings(entries),
    ...suggestion(run, declared),
    ...failed,
  ];
}

export function sweepSection(facts: Facts, targets: Target[]): string[] {
  return [
    "Each sweep ran on the fork's base commit named below. A fix that was not merged into that commit is not part of it.",
    "",
    ...targets.flatMap((target) => [...targetSection(facts, target), ""]),
  ];
}
