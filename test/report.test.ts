import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildReport, longestStretch, runTargets } from "../src/report.ts";
import { openFacts } from "../src/store/facts.ts";
import { loadTargets } from "../src/targets.ts";
import { tempDir } from "./fakes.ts";

const targets = loadTargets(fileURLToPath(new URL("./fixtures/targets.json", import.meta.url)));

test("the longest stretch of an empty log is unknown", () => {
  assert.equal(longestStretch([]), "- Longest untouched stretch: unknown, there is no run log.");
});

test("an empty night claims nothing", (t) => {
  const facts = openFacts(tempDir(t));
  const report = buildReport({ runId: "r", facts, log: [], targets, spent: { runs: 0, usd: 0 }, sonarBaseUrl: "https://s" });
  facts.close();
  assert.match(report, /0 fix\(es\) merged.*1 target\(s\) never tested/);
  assert.match(report, /before and after are unknown/);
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
  assert.match(report, /Longest untouched stretch: 10\.0 min/);
  assert.match(report, /Give the .* fork a SonarQube Cloud project/);
});

test("the sections come in reading order, and only this run's targets are spoken of", (t) => {
  const facts = openFacts(tempDir(t));
  t.after(() => facts.close());
  facts.set("night", "targets", targets);
  const file = fileURLToPath(new URL("./fixtures/no-such-file.json", import.meta.url));
  const report = buildReport({ runId: "r", facts, log: [], targets: runTargets(facts, file), spent: { runs: 0, usd: 0 }, sonarBaseUrl: "https://s" });
  const headings = [...report.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
  assert.deepEqual(headings, [
    "Needs you", "Before and after", "Fixes", "Proven range", "Failed, refused, skipped or parked", "Interruptions", "Cost", "Test adapter",
  ]);
  assert.doesNotMatch(report, /<details>/);
});

test("the adapter is one line per target, and long lists move to the end", (t) => {
  const facts = openFacts(tempDir(t));
  t.after(() => facts.close());
  const name = targets[0]!.name;
  const run = (version: string, unconverted: Record<string, number> = {}) =>
    ({ version, adapter: { eslintVersions: [version], converted: { parserOptions: 2 }, unconverted }, result: { kind: "report", results: [] } });
  facts.add({ id: "probe-a", kind: "probe", target: name, input: { base: "a" } });
  facts.end("probe-a", "done", "tested");
  facts.set("probe-a", "baseline", { runs: [run("9")] });
  facts.set("probe-a", "newer", { runs: [run("10"), run("11", { globals: 1 })] });
  facts.set("probe-a", "verify-1", { after: [run("10")] });
  for (let index = 0; index < 12; index++) {
    facts.add({ id: `job-${index}`, kind: "fix", target: name, input: {} });
    facts.end(`job-${index}`, "parked", "why");
  }
  const report = buildReport({ runId: "r", facts, log: [], targets, spent: { runs: 0, usd: 0 }, sonarBaseUrl: "https://s" });
  assert.match(report, /3 version\(s\), converted: parserOptions 6; unconverted or unknown/);
  assert.match(report, / {2}- \S+ 11: .*unconverted: globals 1/);
  assert.doesNotMatch(report, / {2}- \S+ 10: /);
  assert.match(report, /4 more in Details/);
  assert.ok(report.indexOf("job-11") > report.indexOf("<details>"));
});

test("a worker that was refused a permission is the first thing to decide", (t) => {
  const facts = openFacts(tempDir(t));
  facts.add({ id: "job-a", kind: "fix", target: targets[0]!.name, input: {} });
  facts.end("job-a", "parked", "configuration: tirion permission_fail, no fix was judged: asked for shell");
  const report = buildReport({ runId: "r", facts, log: [], targets, spent: { runs: 1, usd: 1 }, sonarBaseUrl: "https://s" });
  facts.close();
  assert.match(report, /Fix the Tirion worker configuration: `job-a`/);
});
