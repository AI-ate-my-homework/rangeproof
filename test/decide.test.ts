import assert from "node:assert/strict";
import { test } from "node:test";
import { WORKFLOW_CHECKPOINT_RUNNING_METADATA_KEY } from "@future-agi/omega-core";
import { decideThread } from "../src/decide.ts";

const running = { threadId: "job-1", [WORKFLOW_CHECKPOINT_RUNNING_METADATA_KEY]: "token" };
const idle = { threadId: "job-1" };

test("a thread with no stored run is started", () => {
  assert.equal(decideThread(undefined), "start");
});

test("only an interrupted run is resumed", () => {
  assert.equal(decideThread({ status: "failed", metadata: running }), "resume");
});

test("finished, failed, refused and waiting runs return the saved outcome", () => {
  for (const status of ["succeeded", "failed", "refused", "waiting"] as const) {
    assert.equal(decideThread({ status, metadata: idle }), "return", status);
    assert.equal(decideThread({ status }), "return", status);
  }
});
