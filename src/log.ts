import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** Rejects ids that could escape the directory they are used to build paths in. */
export function assertSafeId(id: string): void {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`unsafe id: ${JSON.stringify(id)}`);
}

/** Appends one timestamped line for a step event to <dir>/<runId>.log. */
export function logStep(runId: string, step: string, event: string, dir = "runs"): void {
  assertSafeId(runId);
  mkdirSync(dir, { recursive: true });
  const message = `${step} ${event}`.replace(/[\r\n]+/g, " ");
  appendFileSync(join(dir, `${runId}.log`), `${new Date().toISOString()} ${message}\n`);
}
