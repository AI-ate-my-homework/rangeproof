import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { logStep } from "../src/log.ts";

test("appends one timestamped line per event", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "rangeproof-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  logStep("run-1", "prepare", "start", dir);
  logStep("run-1", "prepare", "multi\nline", dir);
  const lines = readFileSync(join(dir, "run-1.log"), "utf8").trimEnd().split("\n");
  assert.equal(lines.length, 2);
  assert.match(lines[0]!, /^\d{4}-\d\d-\d\dT[\d:.]+Z prepare start$/);
  assert.match(lines[1]!, / prepare multi line$/);
});

test("rejects run ids that would escape the log directory", () => {
  assert.throws(() => logStep("../x", "prepare", "start"), /unsafe id/);
});
