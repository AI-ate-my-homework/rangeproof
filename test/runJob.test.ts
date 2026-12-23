import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runJob } from "../src/runJob.ts";
import type { JobContext } from "../src/steps.ts";

function job(t: TestContext): JobContext {
  const dir = mkdtempSync(join(tmpdir(), "rangeproof-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { jobId: "job-1", stateDir: join(dir, "state"), logDir: join(dir, "runs") };
}

const log = (context: JobContext) => readFileSync(join(context.logDir, "job-1.log"), "utf8");

test("a finished job returns its saved outcome without running again", async (t) => {
  const context = job(t);
  const first = await runJob(context, { slowMs: 50 });
  assert.deepEqual([first.action, first.status], ["start", "succeeded"]);
  const before = log(context);
  assert.deepEqual(await runJob(context, { slowMs: 50 }), { ...first, action: "return" });
  assert.equal(log(context), before);
});

test("the CLI rejects a --slow-ms that is not a delay, before running anything", (t) => {
  const context = job(t);
  const script = fileURLToPath(new URL("../src/runJob.ts", import.meta.url));
  for (const value of ["", "0", "1.5", "soon", "1e3", "2147483648"]) {
    const args = [script, context.jobId, "--state-dir", context.stateDir, "--log-dir", context.logDir, `--slow-ms=${value}`];
    const run = spawnSync(process.execPath, args, { encoding: "utf8" });
    assert.notEqual(run.status, 0, value);
    assert.match(run.stderr, /--slow-ms must be/, value);
  }
  assert.equal(existsSync(context.stateDir), false);
});

test("a failed job is not restarted", async (t) => {
  const context = job(t);
  // An unreadable child record makes slowWork throw.
  mkdirSync(join(context.stateDir, context.jobId), { recursive: true });
  writeFileSync(join(context.stateDir, context.jobId, "child.json"), "not json");
  const first = await runJob(context, { slowMs: 50 });
  assert.deepEqual([first.action, first.status], ["start", "failed"]);
  const before = log(context);
  assert.deepEqual(await runJob(context, { slowMs: 50 }), { ...first, action: "return" });
  assert.equal(log(context), before);
});
