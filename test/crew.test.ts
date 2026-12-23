import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readReply } from "../src/claudeModel.ts";
import { diagnose, parseDiagnosis } from "../src/crew/agents.ts";
import { excerpt } from "../src/crew/fix.ts";
import { dropFlaky } from "../src/crew/runner.ts";
import { acquireLock } from "../src/lock.ts";
import type { TestResult } from "../src/reports.ts";
import { RetryLater } from "../src/retry.ts";
import { openFacts } from "../src/store/facts.ts";
import { REQUIRED_MODEL } from "../src/tirion.ts";
import { fakeBin, tempDir } from "./fakes.ts";

const answer = (result: string, models = [REQUIRED_MODEL]) =>
  JSON.stringify({
    type: "result",
    is_error: false,
    result,
    total_cost_usd: 0.01,
    usage: { input_tokens: 3, output_tokens: 4 },
    modelUsage: Object.fromEntries(models.map((model) => [model, {}])),
  });

test("a reply served by any other model, or by no named model, is rejected", () => {
  assert.equal(readReply(0, answer("hi"), "").text, "hi");
  for (const models of [["claude-haiku-4-5"], [REQUIRED_MODEL, "claude-haiku-4-5"], []]) {
    assert.throws(() => readReply(0, answer("hi", models), ""), /reply refused/);
  }
  assert.throws(() => readReply(0, "not json", ""), /no usable reply/);
  assert.throws(() => readReply(null, "", ""), /no usable reply/);
  assert.throws(() => readReply(1, "", "429 Too Many Requests"), RetryLater);
});

test("a diagnosis must be the agreed JSON", () => {
  const good = { decision: "fix", reason: "r", brief: "b" };
  assert.deepEqual(parseDiagnosis(`\`\`\`json\n${JSON.stringify(good)}\n\`\`\``), good);
  for (const bad of ["null", "no", "{}", JSON.stringify({ ...good, brief: "" }), JSON.stringify({ ...good, decision: "maybe" })]) {
    assert.throws(() => parseDiagnosis(bad), bad);
  }
});

const CLAUDE = `
const input = fs.readFileSync(0, "utf8");
fs.appendFileSync(state.seen, input);
exit(state.code, state.stdout, state.stderr);
`;

test("the Diagnostician hands a fix to the Fixer and keeps a skip", async (t) => {
  for (const [decision, receivedBy] of [["fix", "fixer"], ["skip", "diagnostician"]] as const) {
    const dir = tempDir(t);
    const seen = join(dir, "prompt");
    const reply = answer(JSON.stringify({ decision, reason: "because", brief: "edit lib" }));
    const claude = fakeBin(dir, "claude", CLAUDE, { code: 0, stdout: reply, seen });
    const result = await diagnose("the failure", { claudeBin: claude.path });
    assert.deepEqual([result.decision, result.receivedBy, result.costUsd], [decision, receivedBy, 0.01]);
    const args = claude.calls()[0]!;
    assert.equal(args[args.indexOf("--model") + 1], REQUIRED_MODEL);
    assert.equal(args[args.indexOf("--tools") + 1], "");
  }
});

test("a rate limit stays recognisable through the agent loop", async (t) => {
  const dir = tempDir(t);
  const state = { code: 1, stdout: "", stderr: "You've hit your usage limit", seen: join(dir, "prompt") };
  await assert.rejects(diagnose("x", { claudeBin: fakeBin(dir, "claude", CLAUDE, state).path }), RetryLater);
});

test("only failures that repeat are kept", () => {
  const result = (testId: string, passed: boolean): TestResult => ({ testId, passed, message: passed ? "" : "m", stack: "" });
  const first = [result("a", false), result("b", false), result("gone", false)];
  const { results, flaky } = dropFlaky(first, [result("a", false), result("b", true)]);
  assert.deepEqual(results.map((test) => test.passed), [false, true, false]);
  assert.deepEqual(flaky, ["b"]);
});

test("an excerpt never leaves the package", (t) => {
  const dir = tempDir(t);
  mkdirSync(join(dir, "pkg"));
  writeFileSync(join(dir, "secret"), "s");
  writeFileSync(join(dir, "pkg", "a.js"), "one\ntwo");
  symlinkSync(join(dir, "secret"), join(dir, "pkg", "link"));
  assert.equal(excerpt(join(dir, "pkg"), "a.js", 2), "1| one\n2| two");
  for (const file of ["link", "../secret", "missing"]) assert.equal(excerpt(join(dir, "pkg"), file, 1), "(source unavailable)");
});

test("only one holder of the lock at a time", (t) => {
  const file = join(tempDir(t), "night.lock");
  const release = acquireLock(file)!;
  assert.equal(acquireLock(file), undefined);
  release();
  acquireLock(file)!();
});

test("facts and job endings survive reopening, and the first ending stands", (t) => {
  const dir = tempDir(t);
  const facts = openFacts(dir);
  const job = { id: "j", kind: "fix" as const, target: "t", input: { n: 1 } };
  assert.equal(facts.add(job), true);
  assert.equal(facts.add(job), false);
  facts.set("j", "step", { ok: 1 });
  facts.end("j", "parked", "first");
  facts.end("j", "merged", "second");
  facts.close();
  const again = openFacts(dir);
  assert.deepEqual([again.job("j")!.status, again.job("j")!.reason, again.get("j", "step")], ["parked", "first", { ok: 1 }]);
  assert.equal(again.next(), undefined);
  again.close();
});
