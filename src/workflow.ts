import { defineWorkflow, type OmegaWorkflow, tool, toolStep } from "@future-agi/omega-core";
import { type JobContext, prepare, record, slowWork } from "./steps.ts";

/** prepare -> slowWork -> record, as three tool steps bound to one job. */
export function demoWorkflow(job: JobContext, slowMs?: number): OmegaWorkflow {
  const step = (name: string, run: () => void | Promise<void>) =>
    toolStep(
      name,
      tool({
        name,
        description: `The ${name} step of the demo job.`,
        inputSchema: { type: "object" },
        mutating: true,
        execute: async () => {
          await run();
          return { step: name, jobId: job.jobId };
        },
      }),
      { arguments: {} },
    );

  return defineWorkflow({
    id: "rangeproof-demo",
    name: "rangeproof demo",
    steps: [
      step("prepare", () => prepare(job)),
      step("slowWork", () => slowWork(job, slowMs)),
      step("record", () => record(job)),
    ],
  });
}
