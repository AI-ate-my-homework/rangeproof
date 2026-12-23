import { WORKFLOW_CHECKPOINT_RUNNING_METADATA_KEY, type WorkflowRunRecord } from "@future-agi/omega-core";

export type ThreadDecision = "start" | "resume" | "return";

/**
 * What to do with a thread, from its newest stored run. Omega saves an unfinished run as `failed`
 * with a running marker in its metadata, so the status alone cannot tell a crash from a failure.
 * A `waiting` run is returned too: calling runWorkflow would answer its wait.
 */
export function decideThread(head: Pick<WorkflowRunRecord, "status" | "metadata"> | undefined): ThreadDecision {
  if (head === undefined) return "start";
  const interrupted =
    head.status === "failed" && typeof head.metadata?.[WORKFLOW_CHECKPOINT_RUNNING_METADATA_KEY] === "string";
  return interrupted ? "resume" : "return";
}
