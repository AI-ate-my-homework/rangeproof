// A sweep job: every stable minor release of the peer on the fork's base, one durable step per release,
// newest first. It runs only when no probe or fix is waiting.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AdapterReading } from "../adapter.ts";
import { classify, type VersionClassification, type VersionRun } from "../classify.ts";
import { satisfies } from "../semver.ts";
import type { Job } from "../store/facts.ts";
import { packagesFor, pinsFor, type Target } from "../targets.ts";
import { type Crew, targetOf } from "./context.ts";
import type { GridFact } from "./probe.ts";
import { copyTree, ensureSnapshot, forkHead, listSourceFiles } from "./repo.ts";
import { describeRun, install, testInstalled } from "./runner.ts";
import { minorReleases, type ProbeInput, type Release } from "./scout.ts";
import { runThread, type Step, type StepValue } from "./steps.ts";

export interface SweepInput {
  base: string;
  /** Newest first; fixed when the job is queued, so a restart tests the same list. */
  releases: Release[];
}

export type SweepStatus = "pass" | "fail" | "tooling" | "install-failure";

export interface SweptVersion {
  summary: string;
  version: string;
  status: SweepStatus;
  note: string;
  /** Source causes among the failures. */
  causes: number;
  adapter?: AdapterReading;
  pins?: string[];
}

export interface BaselineFact extends GridFact {
  /** The peer range the package declares at this commit; null if it names none that can be read. */
  declared: string | null;
}

/** What a sweep does to the outside world; tests replace it. */
export interface SweepRunner {
  /** A checkout of the base commit. */
  source(crew: Crew, target: Target, base: string): Promise<string>;
  /** Installs `version` of the peer in the target's one sweep folder and runs the tests. */
  test(target: Target, source: string, dir: string, version: string): Promise<VersionRun>;
}

const read = (path: string): string | undefined => (existsSync(path) ? readFileSync(path, "utf8") : undefined);

/** The version npm really put there; an install that left another one in place tested nothing. */
function installedVersion(tree: string, name: string): string | undefined {
  const text = read(join(tree, "node_modules", name, "package.json"));
  return text === undefined ? undefined : (JSON.parse(text) as { version?: string }).version;
}

/**
 * One folder per target: only the peer is swapped. node_modules is dropped when the other packages
 * change, or when the last install did not finish.
 */
async function testInFolder(target: Target, source: string, dir: string, version: string): Promise<VersionRun> {
  const tree = join(dir, "tree");
  const copied = join(dir, "copied");
  const installed = join(dir, "installed");
  mkdirSync(dir, { recursive: true });
  if (read(copied) !== source) {
    rmSync(installed, { force: true });
    copyTree(source, tree);
    writeFileSync(copied, source);
  }
  const extras = JSON.stringify(packagesFor(target, version));
  if (read(installed) !== extras) rmSync(join(tree, "node_modules"), { recursive: true, force: true });
  rmSync(installed, { force: true });
  const pins = pinsFor(target, version);
  const tested = { version, ...(pins.length > 0 ? { pins } : {}) };
  const broken = await install(target, tree, join(dir, "install"), version);
  if (broken) return { ...tested, result: broken };
  const got = installedVersion(tree, target.peerName);
  if (/^\d+\.\d+\.\d+$/.test(version) && got !== version) {
    return { ...tested, result: { kind: "install-failure", message: `npm installed ${got ?? "nothing"}, not ${version}` } };
  }
  writeFileSync(installed, extras);
  return { ...tested, ...(await testInstalled(target, tree, join(dir, "test"), version)) };
}

export const sandboxRunner: SweepRunner = { source: ensureSnapshot, test: testInFolder };

const sweepDir = (crew: Crew, target: string) => join(crew.runDir, "sweep", target);
const stepName = (version: string) => `v${version.replace(/[^0-9A-Za-z]/g, "_")}`;
const rerunName = (version: string) => `rerun-${stepName(version)}`;

/** The first result of a release, or what its rerun said; undefined if it was never tested. */
export function sweptResult(crew: Pick<Crew, "facts">, id: string, version: string) {
  const first = crew.facts.get<SweptVersion>(id, stepName(version));
  const rerun = crew.facts.get<SweptVersion>(id, rerunName(version));
  return first ? { first, rerun, final: rerun ?? first } : undefined;
}

function declaredRange(source: string, peer: string): string | null {
  try {
    const manifest = JSON.parse(readFileSync(join(source, "package.json"), "utf8")) as {
      peerDependencies?: Record<string, unknown>;
    };
    const range = manifest.peerDependencies?.[peer];
    return typeof range === "string" ? range : null;
  } catch {
    return null;
  }
}

async function baselineStep(crew: Crew, job: Job<SweepInput>, runner: SweepRunner): Promise<StepValue> {
  const target = targetOf(crew, job.target);
  const source = await runner.source(crew, target, job.input.base);
  const runs: VersionRun[] = [];
  for (const version of target.baselineVersions) {
    runs.push(await runner.test(target, source, sweepDir(crew, target.name), version));
  }
  const unusable = runs.find((run) => run.result.kind !== "report");
  if (unusable) crew.facts.end(job.id, "parked", `unknown: baseline ${describeRun(unusable)}`);
  const summary = runs.map(describeRun).join("; ");
  const fact: BaselineFact = {
    summary, runs, flaky: [], sourceFiles: listSourceFiles(source), declared: declaredRange(source, target.peerName),
  };
  return fact;
}

type Judged = Pick<SweptVersion, "status" | "note" | "causes">;

function statusOf({ status, failures }: VersionClassification): SweepStatus {
  if (status === "clean") return "pass";
  if (status === "install-failure") return "install-failure";
  const harness = failures.length > 0 && failures.every((failure) => failure.category === "test-tooling");
  return harness ? "tooling" : "fail";
}

/** Against the baseline of the same commit, so failures the package already had are not held against it. */
export function judge(baseline: GridFact, run: VersionRun): Judged {
  const result = classify(baseline.runs, [run], baseline.sourceFiles);
  if (result.kind === "unknown") return { status: "tooling", note: `unknown: ${result.reason}`, causes: 0 };
  const version = result.versions[0]!;
  const status = statusOf(version);
  const why = version.failures[0]?.message ?? (version.missing.length ? `${version.missing.length} baseline test(s) missing` : "");
  const note = status === "pass" ? "" : why.replace(/\s+/g, " ").slice(0, 300);
  return { status, note, causes: result.causes.length };
}

/** Why this Node cannot run the release, or undefined if it can. */
function engineRefusal({ version, node }: Release): string | undefined {
  if (node === undefined) return undefined;
  const fits = satisfies(process.versions.node, node);
  if (fits) return undefined;
  return fits === false
    ? `not run: ${version} needs node ${node}, this is ${process.versions.node}`
    : `not run: cannot read its engines.node "${node}"`;
}

async function testRelease(crew: Crew, job: Job<SweepInput>, runner: SweepRunner, release: Release): Promise<SweptVersion> {
  const { version } = release;
  const refused = engineRefusal(release);
  if (refused) return { summary: `${version} ${refused}`, version, status: "install-failure", note: refused, causes: 0 };
  const target = targetOf(crew, job.target);
  const source = await runner.source(crew, target, job.input.base);
  const run = await runner.test(target, source, sweepDir(crew, target.name), version);
  const judged = judge(crew.facts.get<BaselineFact>(job.id, "baseline")!, run);
  const { adapter, pins } = run;
  return { summary: `${version} ${judged.status}`, version, ...judged, adapter, pins };
}

/** Releases that failed while every tested neighbour passed. */
export function isolatedFails(statuses: SweepStatus[]): number[] {
  return statuses.flatMap((status, index) => {
    const neighbours = [statuses[index - 1], statuses[index + 1]].filter((entry) => entry !== undefined);
    const alone = neighbours.length > 0 && neighbours.every((entry) => entry === "pass");
    return status === "fail" && alone ? [index] : [];
  });
}

/** A finding with a source cause is probed by itself, which queues the fix job. */
function queueProbe(crew: Crew, job: Job<SweepInput>, version: string): void {
  const { base } = job.input;
  const id = `probe-${job.target}-${version.replace(/[^A-Za-z0-9]/g, "_")}-${base.slice(0, 8)}`;
  const input: ProbeInput = { version, base, exact: true };
  if (crew.facts.add({ id, kind: "probe", target: job.target, input })) crew.log("runner", id, `queued: sweep finding on ${version}`);
}

async function rerunStep(crew: Crew, job: Job<SweepInput>, runner: SweepRunner, release: Release): Promise<StepValue> {
  const again = await testRelease(crew, job, runner, release);
  if (again.status === "fail" && again.causes > 0) queueProbe(crew, job, release.version);
  const found = again.status === "pass" ? "flaky: failed once, passed on the rerun" : `finding: ${again.status} twice`;
  return { ...again, summary: `${release.version} ${found}` };
}

/** The one step this job still needs next, from the stored facts alone. */
function pendingStep(crew: Crew, job: Job<SweepInput>, runner: SweepRunner): Step | undefined {
  const step = (name: string, run: Step["run"]): Step => ({ agent: "runner", name, run });
  const done = (name: string) => crew.facts.get(job.id, name) !== undefined;
  if (!done("baseline")) return step("baseline", () => baselineStep(crew, job, runner));
  const { releases } = job.input;
  const untested = releases.find((release) => !done(stepName(release.version)));
  if (untested) return step(stepName(untested.version), () => testRelease(crew, job, runner, untested));
  const statuses = releases.map((release) => sweptResult(crew, job.id, release.version)!.first.status);
  const suspect = isolatedFails(statuses).map((index) => releases[index]!).find((release) => !done(rerunName(release.version)));
  return suspect && step(rerunName(suspect.version), () => rerunStep(crew, job, runner, suspect));
}

/** Runs one step, then returns so that a waiting probe or fix goes first. */
export async function runSweep(crew: Crew, job: Job<SweepInput>, runner: SweepRunner = sandboxRunner): Promise<void> {
  if ((await forkHead(crew, targetOf(crew, job.target))) !== job.input.base) {
    crew.facts.end(job.id, "superseded", "the fork base moved");
    return;
  }
  const next = pendingStep(crew, job, runner);
  // One thread per step: a thread's definition must not change between an interruption and its resume.
  if (next) await runThread(crew, job, [next], `${job.id}.${next.name}`);
  if (!pendingStep(crew, job, runner)) crew.facts.end(job.id, "done", "swept");
}

async function queueSweep(crew: Crew, target: Target): Promise<void> {
  const base = await forkHead(crew, target);
  const id = `sweep-${target.name}-${base.slice(0, 8)}`;
  if (crew.facts.job(id)) return;
  const from = Math.min(...target.baselineVersions.map((version) => Number(/\d+/.exec(version)?.[0])));
  const releases = await minorReleases(crew.config.registryUrl, target.peerName, from);
  const input: SweepInput = { base, releases };
  if (crew.facts.add({ id, kind: "sweep", target: target.name, input })) {
    crew.log("scout", id, `queued ${releases.length} release(s) of ${target.peerName} on base ${base}`);
  }
}

/** One sweep per target and base. Call when no probe or fix is queued. */
export async function queueSweeps(crew: Crew): Promise<void> {
  for (const target of crew.config.targets) {
    try {
      await queueSweep(crew, target);
      crew.facts.set("sweep", target.name, { error: null });
    } catch (error) {
      const message = (error as Error).message;
      crew.facts.set("sweep", target.name, { error: message });
      crew.log("scout", target.name, `sweep not queued, unknown: ${message}`);
    }
  }
}
