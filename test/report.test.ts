import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildReport } from "../src/report.ts";
import { openFacts } from "../src/store/facts.ts";
import { loadTargets } from "../src/targets.ts";
import { tempDir } from "./fakes.ts";

const targets = loadTargets(fileURLToPath(new URL("./fixtures/targets.json", import.meta.url)));

test("an empty night claims nothing", (t) => {
  const facts = openFacts(tempDir(t));
  const report = buildReport({ runId: "r", facts, log: [], targets, spent: { runs: 0, usd: 0 }, sonarBaseUrl: "https://s" });
  facts.close();
  assert.match(report, /0 fix\(es\) merged.*1 target\(s\) never tested/);
  assert.match(report, /unknown: never tested/);
  assert.match(report, /there is no run log/);
  assert.doesNotMatch(report, /Enjoy the coffee/);
});

test("a kill shows as an interruption and a missing gate is the decision", (t) => {
  const facts = openFacts(tempDir(t));
  facts.add({ id: "job-a", kind: "fix", target: targets[0]!.name, input: {} });
  facts.end("job-a", "parked", "gate not proven: me/x has no SonarQube project");
  const log = [
    "2026-12-23T00:00:00.000Z night - start",
    "2026-12-23T00:01:00.000Z fixer job-a tirion launched (round 1, attempt 1)",
    "2026-12-23T00:05:00.000Z night - resume: previous process last logged at 2026-12-23T00:01:00.000Z",
    "2026-12-23T00:15:00.000Z night - stop: time is up",
  ];
  const report = buildReport({ runId: "r", facts, log, targets, spent: { runs: 1, usd: 1 }, sonarBaseUrl: "https://s" });
  facts.close();
  assert.match(report, /1 Tirion launch/);
  assert.match(report, /killed without a stop line.*4\.0 min gap/);
  assert.match(report, /Final untouched stretch: 10\.0 min/);
  assert.match(report, /Give the .* fork a SonarQube Cloud project/);
});

test("a worker that was refused a permission is the first thing to decide", (t) => {
  const facts = openFacts(tempDir(t));
  facts.add({ id: "job-a", kind: "fix", target: targets[0]!.name, input: {} });
  facts.end("job-a", "parked", "configuration: tirion permission_fail, no fix was judged: asked for shell");
  const report = buildReport({ runId: "r", facts, log: [], targets, spent: { runs: 1, usd: 1 }, sonarBaseUrl: "https://s" });
  facts.close();
  assert.match(report, /Fix the Tirion worker configuration: `job-a`/);
});
