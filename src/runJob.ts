import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { type AgentWorkflowRunStatus, OmegaApp } from "@future-agi/omega-core";
import { decideThread, type ThreadDecision } from "./decide.ts";
import { assertSafeId, logStep, safeId } from "./log.ts";
import { allowedPath } from "./paths.ts";
import type { JobContext } from "./steps.ts";
import { openJobStore } from "./store/index.ts";
import { demoWorkflow } from "./workflow.ts";

export interface JobResult {
  action: ThreadDecision;
  runId: string;
  status: AgentWorkflowRunStatus;
}

/**
 * Starts a new job or resumes an interrupted one; otherwise returns the saved outcome.
 * Only one process may run a given job at a time: a stored run cannot show whether its owner is alive.
 */
export async function runJob(job: JobContext, options: { slowMs?: number } = {}): Promise<JobResult> {
  assertSafeId(job.jobId);
  const { store, checkpointer } = await openJobStore(job.stateDir);
  try {
    const [head] = await store.listByThread(job.jobId, { limit: 1 });
    const action = decideThread(head);
    if (action === "return") return { action, runId: head!.id, status: head!.status };

    const run = await new OmegaApp().runWorkflow(
      demoWorkflow(job, options.slowMs),
      { jobId: job.jobId },
      {
        threadId: job.jobId,
        checkpointer,
        onEvent: (event) => {
          if (event.nodeId !== undefined) logStep(job.jobId, event.nodeId, event.kind, job.logDir);
        },
      },
    );
    return { action, runId: run.id, status: run.status };
  } finally {
    store.close();
  }
}

/** undefined keeps the step's default; anything but a delay a timer can hold is an error. */
function slowMsOf(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const ms = Number(value);
  if (!(/^\d+$/.test(value) && ms > 0 && ms <= 2 ** 31 - 1)) throw new Error("--slow-ms must be a whole number of milliseconds");
  return ms;
}

// CLI: node src/runJob.ts <job-id> [--state-dir state] [--log-dir runs] [--slow-ms 5000]
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "state-dir": { type: "string", default: "state" },
      "log-dir": { type: "string", default: "runs" },
      "slow-ms": { type: "string" },
    },
  });
  const [jobId] = positionals;
  if (!jobId) throw new Error("usage: node src/runJob.ts <job-id> [--state-dir dir] [--log-dir dir] [--slow-ms ms]");
  const slowMs = slowMsOf(values["slow-ms"]);
  const job = { jobId: safeId(jobId), stateDir: allowedPath(values["state-dir"]), logDir: allowedPath(values["log-dir"]) };
  const result = await runJob(job, { slowMs });
  console.log(JSON.stringify(result));
  if (result.status !== "succeeded") process.exitCode = 1;
}
