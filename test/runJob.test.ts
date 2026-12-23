import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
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
