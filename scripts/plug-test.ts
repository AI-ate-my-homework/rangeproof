// Kill test: SIGKILL a running job during slowWork, restart it, and check what happened.
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { type ChildRecord, processStartTime, stopLeftover } from "../src/child.ts";
import { crewPlugTest } from "./crew-plug.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const jobId = `plug-${Date.now()}-${process.pid}`;
const base = resolve(root, "state", "plug-test", jobId);
const logDir = join(base, "runs");
const jobDir = join(base, jobId);
const logFile = join(logDir, `${jobId}.log`);
const childFile = join(jobDir, "child.json");
const startedFile = join(jobDir, "slowWork.done.started");
// Only a limit on waiting for an observed state, so it is far above what a loaded machine needs.
const LIMIT_MS = 5 * 60_000;
// The first child must still be working whenever the restart gets to it; the restarted one only has to finish.
const FIRST_SLOW_MS = 4 * LIMIT_MS;
const RESTART_SLOW_MS = 250;
mkdirSync(base, { recursive: true });

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}

const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");
const count = (event: string) => read(logFile).split("\n").filter((line) => line.endsWith(` ${event}`)).length;
const alive = (child: ChildRecord) => processStartTime(child.pid) === child.startTime;

/** Pids of live slowWork children writing into this test's directory, found independently of child.json. */
function strayChildren(): number[] {
  return readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .map(Number)
    .filter((pid) => {
      try {
        const cmdline = readFileSync(`/proc/${pid}/cmdline`, "utf8");
        return cmdline.includes("slowChild.ts") && cmdline.includes(base) && processStartTime(pid) !== undefined;
      } catch {
        return false; // exited while scanning
      }
    });
}

function startJob(slowMs: number): { child: ChildProcess; done: Promise<{ code: number | null; output: string }> } {
  const paths = ["--state-dir", base, "--log-dir", logDir];
  const child = spawn(
    process.execPath,
    [join(root, "src", "runJob.ts"), jobId, ...paths, "--slow-ms", String(slowMs)],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"], timeout: LIMIT_MS, killSignal: "SIGKILL" },
  );
  let output = "";
  child.stdout!.on("data", (data) => (output += data));
  child.stderr!.on("data", (data) => (output += data));
  const done = once(child, "close").then(([code]) => ({ code: code as number | null, output: output.trim() }));
  return { child, done };
}

let first: ChildRecord | undefined;
try {
  const run1 = startJob(FIRST_SLOW_MS);
  const deadline = Date.now() + LIMIT_MS;
  // The marker appears once the child is recorded and has been told to go.
  const exited = () => run1.child.exitCode !== null || run1.child.signalCode !== null;
  while (!existsSync(startedFile) && !exited() && Date.now() < deadline) await sleep(25);
  if (existsSync(childFile)) first = JSON.parse(read(childFile)) as ChildRecord;
  if (!first || !existsSync(startedFile)) {
    run1.child.kill("SIGKILL");
    throw new Error(`slowWork never started: ${(await run1.done).output}`);
  }
  const runningAtKill = alive(first) && !existsSync(join(jobDir, "slowWork.done"));
  run1.child.kill("SIGKILL");
  await run1.done;
  check("job process was SIGKILLed while slowWork was running", runningAtKill && run1.child.signalCode === "SIGKILL");
  check("slowWork child outlived the killed job", alive(first), `pid ${first.pid}`);

  const run2 = await startJob(RESTART_SLOW_MS).done;
  console.log(`second start: ${run2.output}`);
  check(
    "second start resumed the job and succeeded",
    run2.code === 0 && run2.output.includes('"action":"resume"') && run2.output.includes('"status":"succeeded"'),
  );
  check("restart stopped the leftover child", count("slowWork stopped-leftover") === 1);
  check(
    "prepare ran exactly once",
    count("prepare workflow.step.started") === 1 &&
      count("prepare effect") === 1 &&
      count("prepare skipped") === 0 &&
      existsSync(join(jobDir, "prepare.done")),
  );
  check(
    "final side effect exists exactly once",
    count("record effect") === 1 && readdirSync(jobDir).filter((f) => f.startsWith("record.")).length === 1 &&
      read(join(jobDir, "record.done")) === `${jobId}\n`,
  );
  const second = JSON.parse(read(childFile)) as ChildRecord;
  const strays = strayChildren();
  check("no leftover child is alive", !alive(first) && !alive(second) && strays.length === 0, `strays: ${strays.length}`);

  const before = [read(logFile), read(childFile), readdirSync(jobDir).sort().join()].join("\n");
  const run3 = await startJob(RESTART_SLOW_MS).done;
  console.log(`third start: ${run3.output}`);
  const after = [read(logFile), read(childFile), readdirSync(jobDir).sort().join()].join("\n");
  check(
    "third start does no work",
    run3.code === 0 && run3.output.includes('"action":"return"') && before === after && strayChildren().length === 0,
  );
} catch (error) {
  check("plug test ran to completion", false, String(error));
} finally {
  if (first) await stopLeftover(first);
  for (const pid of strayChildren()) process.kill(pid, "SIGKILL");
}

console.log(`log: ${logFile}`);
await crewPlugTest(check);
console.log(failures === 0 ? "PASS plug-test" : `FAIL plug-test (${failures} failed)`);
process.exitCode = failures === 0 ? 0 : 1;
