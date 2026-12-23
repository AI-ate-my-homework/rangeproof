// Runs one headless Tirion fix in its own process group and classifies what came back.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { type ChildRecord, processStartTime, saveChild, stopLeftover } from "./child.ts";

export const REQUIRED_MODEL = "claude-sonnet-5-6";

export interface TirionOptions {
  cwd: string;
  prompt: string;
  timeoutSec: number;
  maxModelRequests: number;
  /** Unique per job attempt: a finished successful result here is reused, not paid for again. */
  resultFile: string;
  tirionBin?: string;
  /** Called before a new run starts, once any leftover run is stopped; not called when a result is reused. */
  beforeLaunch?: () => void | Promise<void>;
  /** How long past timeoutSec before the process group is killed. */
  graceSec?: number;
}

export type TirionOutcome =
  | "done"
  | "incomplete"
  | "provider-unreachable"
  | "rate-limited"
  | "timeout"
  | "refused"
  /** The run asked for something we do not allow: our configuration is at fault, not the fix. */
  | "permission-fail"
  | "failed";

export interface TirionResult {
  outcome: TirionOutcome;
  reason: string;
  exitCode: number | null;
  /** null means unknown, never zero. */
  usage: { inputTokens: number; outputTokens: number } | null;
  costUsd: number | null;
  servedModels: string[];
  /** From incomplete.had_tool_successes; null if the result does not say. */
  hadToolSuccesses: boolean | null;
  finalText: string | null;
  reused: boolean;
}

interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  estimated_usd_micros?: number;
  provider_requests?: { served_model?: string; response_accepted?: boolean }[];
}

interface Report {
  exit_code?: number;
  exit_classification?: string;
  final_text?: string;
  error?: string;
  incomplete?: { had_tool_successes?: boolean };
  model_steps?: number;
  usage?: { turn?: Usage; session?: Usage };
}

interface Run {
  exitCode: number | null;
  report: Report | undefined;
  stderr: string;
  timedOut: boolean;
}

type SavedRun = ChildRecord & { promptHash: string };

export const RATE_LIMIT =
  /usage limit|rate.?limit|(plan|weekly|session|5-hour) limit|hit your limit|quota exceeded|insufficient_quota|too many requests/i;

function readJson<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return undefined; // missing or partly written: the caller treats it as unknown
  }
}

function models(report: Report | undefined) {
  const requests = [report?.usage?.turn, report?.usage?.session].flatMap((usage) => usage?.provider_requests ?? []);
  return {
    served: [...new Set(requests.flatMap((request) => request.served_model ?? []))],
    unnamed: requests.some((request) => request.response_accepted === true && !request.served_model),
  };
}

function measured(report: Report | undefined): Pick<TirionResult, "usage" | "costUsd"> {
  const usage = report?.usage?.session ?? report?.usage?.turn;
  const { input_tokens: input, output_tokens: output, estimated_usd_micros: micros } = usage ?? {};
  return {
    usage: input === undefined || output === undefined ? null : { inputTokens: input, outputTokens: output },
    costUsd: micros === undefined ? null : micros / 1_000_000,
  };
}

function isRateLimited({ exitCode, report, stderr }: Run): boolean {
  if (exitCode === 0 || exitCode === 143) return false;
  // Only error text: tool traces and the model's answer may merely mention limits.
  const errors = stderr.split("\n").filter((line) => line.startsWith("error:"));
  return RATE_LIMIT.test([report?.error ?? "", ...errors].join("\n"));
}

function classify(run: Run): [TirionOutcome, string] {
  const { exitCode, report, timedOut } = run;
  if (timedOut || exitCode === 143) return ["timeout", "run exceeded its time limit"];
  if (isRateLimited(run)) return ["rate-limited", report?.error ?? "plan or rate limit reached"];
  if (exitCode === 75) return ["provider-unreachable", "provider unreachable, retry later"];
  if (!report || report.exit_code !== exitCode) return ["failed", `no matching result file, exit ${exitCode}`];
  if (exitCode === 0) return ["done", "completed"];
  if (report.exit_classification === "permission_fail") {
    return ["permission-fail", report.error ?? "the run asked for a permission"];
  }
  if (exitCode === 1) return ["incomplete", report.error ?? "run did not complete"];
  return ["failed", report.error ?? `unexpected exit ${exitCode}`];
}

function assess(run: Run, reused = false): TirionResult {
  const { served, unnamed } = models(run.report);
  let [outcome, reason] = classify(run);
  const wrong = served.filter((model) => model !== REQUIRED_MODEL);
  // A failed run that reports no model step has nothing to verify; its own error is the better reason.
  const ran = outcome === "incomplete" || outcome === "permission-fail";
  const answered = outcome === "done" || (ran && run.report?.model_steps !== 0);
  if (wrong.length) [outcome, reason] = ["refused", `served by ${wrong.join(", ")}, not ${REQUIRED_MODEL}`];
  else if (answered && (unnamed || !served.length)) [outcome, reason] = ["refused", "served model cannot be verified"];
  return {
    outcome,
    reason,
    exitCode: run.exitCode,
    ...measured(run.report),
    servedModels: served,
    hadToolSuccesses: run.report?.incomplete?.had_tool_successes ?? null,
    finalText: outcome === "refused" ? null : (run.report?.final_text ?? null),
    reused,
  };
}

function argsFor(options: TirionOptions, resultFile: string): string[] {
  // A leading @ would be read as a file path and a leading - as a flag.
  const prompt = /^[@-]/.test(options.prompt) ? ` ${options.prompt}` : options.prompt;
  return [
    "--prompt", prompt,
    "--cd", resolve(options.cwd),
    "--access", "workspace",
    "--prompt-permission-mode", "fail-on-ask",
    // The worker only reads and edits files: the crew runs the package's code, in its own sandbox.
    "--deny-tool", "shell",
    "--shell-sandbox", "required",
    "--format", "result-json",
    "--result-file", resultFile,
    "--timeout", String(options.timeoutSec),
    "--max-model-requests", String(options.maxModelRequests),
    "--build-base-model", REQUIRED_MODEL,
    "--no-memory-auto-save",
  ];
}

function killGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

/** The child works on untrusted packages, so it gets none of our publishing or Sonar tokens. */
function childEnv(): NodeJS.ProcessEnv {
  const { SONAR_TOKEN: _sonar, GH_TOKEN: _gh, GITHUB_TOKEN: _github, ...env } = process.env;
  return env;
}

async function launch(options: TirionOptions, resultFile: string, promptHash: string): Promise<Run> {
  const stderrFile = `${resultFile}.stderr`;
  const stderr = openSync(stderrFile, "w");
  const child = spawn(options.tirionBin ?? "tirion", argsFor(options, resultFile), {
    cwd: options.cwd,
    env: childEnv(),
    detached: true,
    stdio: ["ignore", "ignore", stderr],
  });
  closeSync(stderr);
  const exited = once(child, "exit");
  const { pid } = child;
  if (pid === undefined) await exited; // rejects with the spawn error
  // An already exited child has no start time; "" never matches a live process.
  const startTime = processStartTime(pid!) ?? "";
  saveChild(`${resultFile}.child.json`, { pid: pid!, startTime, group: true, promptHash } as SavedRun);

  let timedOut = false;
  const watchdog = setTimeout(() => {
    timedOut = true;
    killGroup(pid!);
  }, (options.timeoutSec + (options.graceSec ?? 30)) * 1000);
  const [exitCode] = (await exited) as [number | null];
  clearTimeout(watchdog);
  killGroup(pid!); // nothing the run started may keep editing the worktree
  return {
    exitCode,
    report: readJson<Report>(resultFile),
    stderr: readFileSync(stderrFile, "utf8").slice(-16_384),
    timedOut,
  };
}

/** Rejects only if tirion cannot be started; every finished run resolves to a classified result. */
export async function runTirion(options: TirionOptions): Promise<TirionResult> {
  const resultFile = resolve(options.resultFile);
  mkdirSync(dirname(resultFile), { recursive: true });
  const promptHash = createHash("sha256").update(`${resolve(options.cwd)}\0${options.prompt}`).digest("hex");
  const childFile = `${resultFile}.child.json`;
  const saved = existsSync(childFile) ? readJson<SavedRun>(childFile) : undefined;
  if (saved) {
    await stopLeftover(saved);
    const report = readJson<Report>(resultFile);
    if (saved.promptHash === promptHash && report?.exit_code === 0) {
      return assess({ exitCode: 0, report, stderr: "", timedOut: false }, true);
    }
  }
  rmSync(resultFile, { force: true }); // never read an earlier attempt's answer as this one's
  await options.beforeLaunch?.();
  return assess(await launch(options, resultFile, promptHash));
}
