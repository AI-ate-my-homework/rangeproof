import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ChildRecord, processStartTime, stopLeftover } from "./child.ts";
import { assertSafeId, logStep } from "./log.ts";
import { writeOnce } from "./once.ts";

export interface JobContext {
  jobId: string;
  stateDir: string;
  logDir: string;
}

function jobDir({ jobId, stateDir }: JobContext): string {
  assertSafeId(jobId);
  const dir = join(stateDir, jobId);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function effect(job: JobContext, step: string): void {
  const created = writeOnce(join(jobDir(job), `${step}.done`), `${job.jobId}\n`);
  logStep(job.jobId, step, created ? "effect" : "skipped", job.logDir);
}

export function prepare(job: JobContext): void {
  effect(job, "prepare");
}

export function record(job: JobContext): void {
  effect(job, "record");
}

export async function slowWork(job: JobContext, durationMs = 5000): Promise<void> {
  const dir = jobDir(job);
  const output = join(dir, "slowWork.done");
  const childFile = join(dir, "child.json");

  if (existsSync(childFile)) {
    const leftover = JSON.parse(readFileSync(childFile, "utf8")) as ChildRecord;
    if (await stopLeftover(leftover)) logStep(job.jobId, "slowWork", "stopped-leftover", job.logDir);
  }
  if (existsSync(output)) {
    logStep(job.jobId, "slowWork", "skipped", job.logDir);
    return;
  }

  const script = fileURLToPath(new URL("./slowChild.ts", import.meta.url));
  const child = spawn(process.execPath, [script, output, String(durationMs)], {
    stdio: ["pipe", "ignore", "ignore"],
  });
  const exited = once(child, "exit");
  if (child.pid === undefined) await exited; // rejects with the spawn error
  const pid = child.pid as number;
  const startTime = processStartTime(pid);
  if (startTime === undefined) throw new Error("slowWork child exited before it was recorded");
  writeFileSync(`${childFile}.tmp`, JSON.stringify({ pid, startTime } satisfies ChildRecord));
  renameSync(`${childFile}.tmp`, childFile);
  logStep(job.jobId, "slowWork", `started pid=${pid}`, job.logDir);
  child.stdin.end("go");

  const [code, signal] = await exited;
  if (code !== 0) throw new Error(`slowWork child failed: code=${code} signal=${signal}`);
  logStep(job.jobId, "slowWork", "effect", job.logDir);
}
