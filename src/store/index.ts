import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createWorkflowCheckpointer, SqliteWorkflowRunStore, type WorkflowCheckpointer } from "@future-agi/omega-core";

export interface JobStore {
  store: SqliteWorkflowRunStore;
  checkpointer: WorkflowCheckpointer;
}

/** Opens <stateDir>/workflow-runs.db. The caller closes `store`. */
export async function openJobStore(stateDir: string): Promise<JobStore> {
  mkdirSync(stateDir, { recursive: true });
  const store = await SqliteWorkflowRunStore.open(join(stateDir, "workflow-runs.db"));
  return { store, checkpointer: createWorkflowCheckpointer({ store, durability: "sync" }) };
}
