import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createBudget } from "../src/budget.ts";
import { tempDir } from "./fakes.ts";

test("caps belong to the night id and survive a restart, whatever the clock says", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-23T11:00:00Z") });
  const options = { file: join(tempDir(t), "budget.db"), night: "night-1", maxRuns: 3, maxUsd: 5, reserveUsdPerRun: 2 };
  const budget = createBudget(options);
  assert.deepEqual(budget.reserve("a-1"), { ok: true, alreadyReserved: false });
  assert.deepEqual(budget.reserve("a-1"), { ok: true, alreadyReserved: true });
  assert.equal(budget.reserve("b-1").ok, true);
  assert.equal(budget.reserve("c-1").ok, false); // $4 held, $2 more would pass $5

  t.mock.timers.setTime(new Date("2026-12-23T13:00:00Z").getTime()); // past noon UTC, new process
  const restarted = createBudget(options);
  restarted.settle("a-1", 0.5);
  restarted.settle("b-1", null); // unknown cost stays charged
  assert.deepEqual(restarted.spentTonight(), { runs: 2, usd: 2.5 });
  assert.equal(restarted.reserve("c-1").ok, true);
  restarted.settle("c-1", 0);
  assert.equal(restarted.reserve("d-1").ok, false); // run cap

  const nextNight = createBudget({ ...options, night: "night-2" });
  assert.deepEqual(nextNight.reserve("a-1"), { ok: true, alreadyReserved: false });
  assert.equal(nextNight.spentTonight().runs, 1);
});

test("an unreadable store refuses runs", (t) => {
  const file = join(tempDir(t), "budget.db");
  writeFileSync(file, "not a database, just some text that is long enough".repeat(20));
  const result = createBudget({ file, night: "n", maxRuns: 1, maxUsd: 1, reserveUsdPerRun: 1 }).reserve("a");
  assert.equal(result.ok, false);
});
