import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { processStartTime, stopLeftover } from "../src/child.ts";
import { type JobContext, prepare, record, slowWork } from "../src/steps.ts";

function job(t: TestContext): JobContext {
  const dir = mkdtempSync(join(tmpdir(), "rangeproof-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { jobId: "job-1", stateDir: join(dir, "state"), logDir: join(dir, "runs") };
}

test("each step's effect happens once when re-run", async (t) => {
  const context = job(t);
  for (let i = 0; i < 2; i++) {
    prepare(context);
    await slowWork(context, 50);
    record(context);
  }
  const log = readFileSync(join(context.logDir, "job-1.log"), "utf8");
  for (const step of ["prepare", "slowWork", "record"]) {
    assert.equal(log.match(new RegExp(` ${step} effect$`, "gm"))?.length, 1, step);
    assert.equal(log.match(new RegExp(` ${step} skipped$`, "gm"))?.length, 1, step);
  }
});

test("stops a leftover child only when pid and start time both match", async (t) => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  t.after(() => child.kill("SIGKILL"));
  const exited = once(child, "exit");
  const pid = child.pid!;
  const startTime = processStartTime(pid)!;

  assert.equal(await stopLeftover({ pid, startTime: `${startTime}0` }), false);
  assert.equal(processStartTime(pid), startTime);
  assert.equal(await stopLeftover({ pid, startTime }), true);
  await exited;
  assert.equal(processStartTime(pid), undefined);
});
