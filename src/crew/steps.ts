// Runs a job's steps as one Omega workflow thread. Every step checks the stored facts before doing anything.
import { defineWorkflow, type OmegaWorkflowStep, tool, toolStep } from "@future-agi/omega-core";
import { openJobStore } from "../store/index.ts";
import type { Job } from "../store/facts.ts";
import { createCrewApp } from "./agents.ts";
import type { Crew } from "./context.ts";

/** What a step did, stored under its name. `undefined`: it did not apply, so nothing is stored. */
export type StepValue = { summary: string } | undefined;

export interface Step {
  agent: "runner" | "diagnostician" | "fixer" | "gatekeeper";
  name: string;
  run(): Promise<StepValue> | StepValue;
}

async function perform(crew: Crew, job: Job, { agent, name, run }: Step): Promise<void> {
  if (crew.facts.job(job.id)?.status !== "queued") return;
  if (crew.facts.get(job.id, name) !== undefined) return crew.log(agent, job.id, `${name}: already done`);
  const value = await run();
  if (value === undefined) return;
  crew.facts.set(job.id, name, value);
  crew.log(agent, job.id, `${name}: ${value.summary}`);
}

function workflowStep(id: string, name: string, description: string, run: () => Promise<void>): OmegaWorkflowStep {
  const execute = async () => {
    await run();
    return { step: id };
  };
  return toolStep(id, tool({ name, description, inputSchema: { type: "object" }, mutating: true, execute }), { arguments: {} });
}

/** A one-step workflow with no thread, for work that is safe to repeat (Scout, Reporter). */
export async function runOnce(agent: "scout" | "reporter", run: () => Promise<void>): Promise<void> {
  let failure: unknown;
  const step = workflowStep(agent, `${agent}_run`, `the ${agent}'s work`, () =>
    run().catch((error: unknown) => {
      failure = error;
      throw error;
    }),
  );
  const result = await createCrewApp().runWorkflow(defineWorkflow({ id: `rangeproof-${agent}`, name: agent, steps: [step] }), {});
  if (result.status !== "succeeded") throw failure ?? new Error(`workflow ${result.status}`);
}

/** Throws what a step threw. An interrupted thread resumes; a finished or failed one starts over. */
export async function runThread(crew: Crew, job: Job, steps: Step[], threadId = job.id): Promise<void> {
  let failure: unknown;
  const toToolStep = (step: Step) =>
    workflowStep(step.name, `${step.agent}_${step.name}`, `${job.kind} step ${step.name}`, () =>
      perform(crew, job, step).catch((error: unknown) => {
        failure = error;
        throw error;
      }),
    );
  const workflow = defineWorkflow({ id: `rangeproof-${job.kind}`, name: `rangeproof ${job.kind}`, steps: steps.map(toToolStep) });
  const { store, checkpointer } = await openJobStore(crew.runDir);
  try {
    const run = await createCrewApp().runWorkflow(workflow, {}, { threadId, checkpointer });
    if (run.status !== "succeeded") throw failure ?? new Error(`workflow ${run.status}`);
  } finally {
    store.close();
  }
}
