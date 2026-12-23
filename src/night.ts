// npm run night -- --hours 6.25 --run-id X: works the queue until time is up, surviving kills.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { type Crew, type CrewConfig, openCrew } from "./crew/context.ts";
import { runFix } from "./crew/fix.ts";
import { type FixInput, runProbe } from "./crew/probe.ts";
import { type ProbeInput, scout } from "./crew/scout.ts";
import { queuePatchSweeps, queueSweeps, runSweep, type SweepInput } from "./crew/sweep.ts";
import { assertSafeId, safeId } from "./log.ts";
import { acquireLock } from "./lock.ts";
import { allowedPath, allowedTool } from "./paths.ts";
import { RetryLater } from "./retry.ts";
import type { Job } from "./store/facts.ts";
import { loadTargets, type Target } from "./targets.ts";

export interface NightOptions {
  hours: number;
  idleMs: number;
  retryDelayMs: number;
  /** Stop at an empty queue instead of idling; for tests and one-off runs. */
  exitWhenIdle: boolean;
}

const MAX_ERRORS = 3;
const MAX_DELAY_MS = 30 * 60_000;

function runJob(crew: Crew, job: Job): Promise<void> {
  if (job.kind === "sweep" || job.kind === "patch") return runSweep(crew, job as Job<SweepInput>);
  return job.kind === "probe" ? runProbe(crew, job as Job<ProbeInput>) : runFix(crew, job as Job<FixInput>);
}

/** The next job that is not a patch sweep. */
function pressing(crew: Crew): Job | undefined {
  const job = crew.facts.next();
  return job?.kind === "patch" ? undefined : job;
}

/**
 * The next job. With only patch sweeps left, or nothing, it asks the Scout, then for range sweeps, and
 * last for patch sweeps. Patch sweeps can fill a night, so while they do it still looks every `everyMs`.
 */
function jobSource(crew: Crew, everyMs: number) {
  let lookedAt = 0;
  return async (): Promise<Job | undefined> => {
    const queued = crew.facts.next();
    if (queued && (queued.kind !== "patch" || Date.now() - lookedAt < everyMs)) return queued;
    lookedAt = Date.now();
    await scout(crew);
    if (!pressing(crew)) await queueSweeps(crew);
    if (!crew.facts.next()) await queuePatchSweeps(crew);
    return crew.facts.next();
  };
}

/** Runs one job and returns how long to wait before the next; a failure never leaves this function. */
async function work(crew: Crew, job: Job, retryDelayMs: number): Promise<number> {
  try {
    await runJob(crew, job);
    crew.facts.set("night", "retries", 0);
  } catch (error) {
    const message = (error as Error).message;
    if (error instanceof RetryLater) {
      const retries = (crew.facts.get<number>("night", "retries") ?? 0) + 1;
      crew.facts.set("night", "retries", retries);
      const delay = Math.min(retryDelayMs * 2 ** (retries - 1), MAX_DELAY_MS);
      crew.log("night", job.id, `waiting ${Math.round(delay / 1000)}s: ${message}`);
      return delay;
    }
    const errors = (crew.facts.get<number>(job.id, "errors") ?? 0) + 1;
    crew.facts.set(job.id, "errors", errors);
    crew.log("night", job.id, `error ${errors}/${MAX_ERRORS}: ${message}`);
    if (errors >= MAX_ERRORS) crew.facts.end(job.id, "parked", `failed ${errors} times: ${message}`);
  }
  return 0;
}

async function loop(crew: Crew, options: NightOptions, deadline: number, stop: AbortSignal): Promise<string> {
  const pause = (ms: number) => sleep(Math.max(Math.min(ms, deadline - Date.now()), 0), undefined, { signal: stop });
  await scout(crew);
  const nextJob = jobSource(crew, options.idleMs);
  while (Date.now() < deadline) {
    stop.throwIfAborted();
    const job = await nextJob();
    if (job) {
      await pause(await work(crew, job, options.retryDelayMs));
    } else {
      if (options.exitWhenIdle) return "queue empty (--exit-when-idle)";
      crew.log("night", "-", `idle: queue empty, checking npm and fork bases again in ${options.idleMs / 60_000} min`);
      await pause(options.idleMs);
    }
  }
  return "time is up";
}

/** "start", or "resume" with the time of the last thing the previous process logged. */
function opening({ config }: Crew): string {
  const file = join(config.logDir, `${config.runId}.log`);
  if (!existsSync(file)) return "start";
  const last = readFileSync(file, "utf8").trimEnd().split("\n").at(-1)!;
  return `resume: previous process last logged at ${last.split(" ")[0]}`;
}

function overrides(config: CrewConfig): string[] {
  const bins = ["tirionBin", "claudeBin", "ghBin", "gitBin"] as const;
  return [
    ...bins.filter((key) => config[key]).map((key) => `${key}=${config[key]}`),
    ...(config.sonarBaseUrl === "https://sonarcloud.io" ? [] : [`sonar=${config.sonarBaseUrl}`]),
    ...(config.registryUrl === "https://registry.npmjs.org" ? [] : [`registry=${config.registryUrl}`]),
  ];
}

function status(crew: Crew): string {
  const jobs = crew.facts.jobs();
  const queued = jobs.filter((job) => job.status === "queued");
  const spent = crew.budget.spentTonight();
  return `jobs ${jobs.length - queued.length}/${jobs.length} done, now ${crew.facts.next()?.id ?? "idle"}, tirion ${spent.runs} run(s) ~$${spent.usd.toFixed(2)}`;
}

/** The report speaks of this run's targets only, so they are stored; a resume keeps the earlier ones. */
function recordTargets({ facts, config }: Crew): void {
  const earlier = facts.get<Target[]>("night", "targets") ?? [];
  const all = new Map([...earlier, ...config.targets].map((target) => [target.name, target]));
  facts.set("night", "targets", [...all.values()]);
}

/** Returns false when another night holds the lock. */
export async function runNight(config: CrewConfig, options: NightOptions): Promise<boolean> {
  assertSafeId(config.runId);
  const release = acquireLock(join(config.stateDir, "night.lock"));
  if (!release) return false;
  const crew = openCrew(config);
  const stop = new AbortController();
  const onSignal = (signal: NodeJS.Signals) => stop.abort(new Error(signal));
  process.once("SIGINT", onSignal).once("SIGTERM", onSignal);
  const heartbeat = setInterval(() => {
    let line: string;
    try {
      line = status(crew);
    } catch (error) {
      line = `status unknown: ${(error as Error).message}`; // a heartbeat must never stop the night
    }
    console.log(`${new Date().toISOString()} heartbeat: ${line}`);
    crew.log("night", "-", `heartbeat: ${line}`);
  }, 60_000);
  try {
    const deadline = crew.facts.get<number>("night", "deadline") ?? Date.now() + options.hours * 3_600_000;
    crew.facts.set("night", "deadline", deadline);
    crew.facts.set("night", "overrides", overrides(config));
    recordTargets(crew);
    crew.log("night", "-", opening(crew));
    console.log(`night ${config.runId}: until ${new Date(deadline).toISOString()}; ${status(crew)}`);
    const reason = await loop(crew, options, deadline, stop.signal).catch((error: unknown) => {
      if (!stop.signal.aborted) throw error;
      return `signal ${(stop.signal.reason as Error).message}`;
    });
    crew.log("night", "-", `stop: ${reason}`);
    console.log(`night ${config.runId}: stopped, ${reason}; ${status(crew)}`);
  } catch (error) {
    crew.log("night", "-", `stop: crashed: ${(error as Error).message}`);
    throw error;
  } finally {
    clearInterval(heartbeat);
    process.off("SIGINT", onSignal).off("SIGTERM", onSignal);
    crew.facts.close();
    release();
  }
  return true;
}

function positive(name: string, value: string): number {
  const number = Number(value);
  if (!(Number.isFinite(number) && number > 0)) throw new Error(`--${name} must be a positive number`);
  return number;
}

async function main(): Promise<void> {
  const text = (value: string) => ({ type: "string" as const, default: value });
  const { values } = parseArgs({
    options: {
      "run-id": { type: "string" },
      hours: text("6.25"),
      "state-dir": text("state"),
      "log-dir": text("runs"),
      targets: text("targets.json"),
      "max-runs": text("12"),
      "max-usd": text("10"),
      "reserve-usd": text("1"),
      "retry-delay-seconds": text("60"),
      "exit-when-idle": { type: "boolean", default: false },
    },
  });
  const env = process.env;
  if (!values["run-id"]) throw new Error("usage: npm run night -- --hours 6.25 --run-id <id>");
  if (!env.RANGEPROOF_OWNER) throw new Error("set RANGEPROOF_OWNER to the account that owns the forks");
  const config: CrewConfig = {
    runId: safeId(values["run-id"]),
    stateDir: allowedPath(values["state-dir"]),
    logDir: allowedPath(values["log-dir"]),
    targets: loadTargets(allowedPath(values.targets)),
    owner: env.RANGEPROOF_OWNER,
    maxRuns: positive("max-runs", values["max-runs"]),
    maxUsd: positive("max-usd", values["max-usd"]),
    reserveUsdPerRun: positive("reserve-usd", values["reserve-usd"]),
    tirionBin: allowedTool("tirion", env.RANGEPROOF_TIRION_BIN),
    claudeBin: allowedTool("claude", env.RANGEPROOF_CLAUDE_BIN),
    ghBin: allowedTool("gh", env.RANGEPROOF_GH_BIN),
    gitBin: allowedTool("git", env.RANGEPROOF_GIT_BIN),
    sonarBaseUrl: env.RANGEPROOF_SONAR_URL ?? "https://sonarcloud.io",
    registryUrl: env.RANGEPROOF_REGISTRY_URL ?? "https://registry.npmjs.org",
    tirionTimeoutSec: 1800,
    tirionMaxRequests: 60,
  };
  if (config.targets.length === 0) throw new Error(`${values.targets} lists no targets`);
  const started = await runNight(config, {
    hours: positive("hours", values.hours),
    idleMs: 10 * 60_000,
    retryDelayMs: positive("retry-delay-seconds", values["retry-delay-seconds"]) * 1000,
    exitWhenIdle: values["exit-when-idle"],
  });
  if (!started) {
    console.error("another night is already running on this state directory");
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
