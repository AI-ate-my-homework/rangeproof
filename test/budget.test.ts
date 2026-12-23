import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createBudget } from "../src/budget.ts";
import { tempDir } from "./fakes.ts";

test("run and USD caps survive a restart and reset the next night", (t) => {
  let time = new Date("2026-12-23T23:00:00Z");
  const options = { file: join(tempDir(t), "budget.db"), maxRuns: 3, maxUsd: 5, reserveUsdPerRun: 2, now: () => time };
  const budget = createBudget(options);
  assert.deepEqual(budget.reserve("a-1"), { ok: true, alreadyReserved: false });
  assert.deepEqual(budget.reserve("a-1"), { ok: true, alreadyReserved: true });
  assert.equal(budget.reserve("b-1").ok, true);
  assert.equal(budget.reserve("c-1").ok, false); // $4 held, $2 more would pass $5

  time = new Date("2026-12-24T02:00:00Z"); // same night, new process
  const restarted = createBudget(options);
  restarted.settle("a-1", 0.5);
  restarted.settle("b-1", null); // unknown cost stays charged
  assert.deepEqual(restarted.spentTonight(), { runs: 2, usd: 2.5 });
  assert.equal(restarted.reserve("c-1").ok, true);
  restarted.settle("c-1", 0);
  assert.equal(restarted.reserve("d-1").ok, false); // run cap

  time = new Date("2026-12-24T13:00:00Z");
  assert.equal(restarted.reserve("d-1").ok, true);
});

test("an unreadable store refuses runs", (t) => {
  const file = join(tempDir(t), "budget.db");
  writeFileSync(file, "not a database, just some text that is long enough".repeat(20));
  const result = createBudget({ file, maxRuns: 1, maxUsd: 1, reserveUsdPerRun: 1 }).reserve("a");
  assert.equal(result.ok, false);
});
