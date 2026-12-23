import assert from "node:assert/strict";
import { test } from "node:test";
import type { VersionRun } from "../src/classify.ts";
import type { Crew } from "../src/crew/context.ts";
import type { FixInput } from "../src/crew/probe.ts";
import { pullBody } from "../src/crew/pull.ts";
import { type Job, openFacts } from "../src/store/facts.ts";
import type { Target } from "../src/targets.ts";
import { tempDir } from "./fakes.ts";

const run = (version: string, passed: boolean, adapter?: VersionRun["adapter"]): VersionRun => ({
  version,
  result: { kind: "report", results: [{ testId: "t", passed, message: "", stack: "" }] },
  ...(adapter ? { adapter } : {}),
});
const counts = { eslintVersions: ["10.0.0"], converted: { env: 2 }, unconverted: {} };
const input = { version: "10", base: "b", probeId: "p", causeKey: "k", cause: { api: "x `y`", message: "x `y` is not a function", frame: { file: "lib/a.js", line: 1 }, sites: [{ file: "lib/a.js", line: 1, count: 3 }], count: 3, testIds: ["t"], versions: ["10"] } };
const job = { id: "j", kind: "fix", target: "pkg", input, status: "queued", reason: "" } as unknown as Job<FixInput>;
const target = { peerName: "eslint" } as Target;

test("the body shows the stored grid, counts, author and run id", (t) => {
  const facts = openFacts(tempDir(t));
  const crew = { facts, config: { runId: "night-7" } } as unknown as Crew;
  facts.set("p", "baseline", { runs: [run("8", true)] });
  facts.set("p", "newer", { runs: [run("10", false, counts)] });
  facts.set("j", "fix-1", { servedModels: ["claude-sonnet-5-6"] });
  facts.set("j", "verify-1", { after: [run("8", true), run("10", true, counts)] });
  const body = pullBody(crew, job, target, 1);
  facts.close();
  assert.match(body, /run id `night-7`/);
  assert.match(body, /\| eslint 8 \| 1 passed, 0 failed \| 1 passed, 0 failed \|/);
  assert.match(body, /\| eslint 10 \| 0 passed, 1 failed \| 1 passed, 0 failed \|/);
  assert.match(body, /eslint 10, before the fix: `converted: env 2; unconverted: none`/);
  assert.match(body, /eslint 10, after the fix: `converted: env 2/);
  assert.match(body, /written by Tirion with claude-sonnet-5-6\./);
  assert.match(body, /`x 'y' is not a function`/);
  assert.match(body, /- `lib\/a\.js:1 \(3 failures\)`/);
});

test("what was not stored is not claimed", (t) => {
  const facts = openFacts(tempDir(t));
  const body = pullBody({ facts, config: { runId: "r" } } as unknown as Crew, job, target, 1);
  facts.close();
  assert.match(body, /Fix author: unknown/);
  assert.match(body, /no test run is stored/);
  assert.match(body, /No stored run used the test adapter/);
  assert.doesNotMatch(body, /written by Tirion/);
});
