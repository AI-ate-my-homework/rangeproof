import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { processStartTime } from "../src/child.ts";
import { REQUIRED_MODEL, runTirion, type TirionOptions } from "../src/tirion.ts";
import { fakeBin, tempDir } from "./fakes.ts";

// Writes state.report to --result-file, or hangs with a grandchild when told to.
const TIRION = `
if (state.hang) {
  const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
  fs.writeFileSync(state.hang, String(child.pid));
  setInterval(() => {}, 1000);
} else {
  if (state.report) fs.writeFileSync(args[args.indexOf("--result-file") + 1], JSON.stringify(state.report));
  exit(state.code, "", state.stderr ?? "");
}
`;

const usage = (model: string | undefined) => ({
  session: {
    input_tokens: 10,
    output_tokens: 2,
    estimated_usd_micros: 62_332,
    provider_requests: [{ served_model: model, response_accepted: true }],
  },
});
const report = (code: number, extra: object = {}) => ({ exit_code: code, usage: usage(REQUIRED_MODEL), ...extra });

function setup(t: TestContext, state: object) {
  const dir = tempDir(t);
  const fake = fakeBin(dir, "tirion", TIRION, state);
  const options: TirionOptions = {
    cwd: dir,
    prompt: "fix it",
    timeoutSec: 60,
    maxModelRequests: 20,
    resultFile: join(dir, "result.json"),
    tirionBin: fake.path,
  };
  return { dir, fake, options };
}

test("a successful run returns usage and cost, and is not paid for twice", async (t) => {
  const { fake, options } = setup(t, { code: 0, report: report(0, { final_text: "ok" }) });
  const first = await runTirion(options);
  assert.deepEqual([first.outcome, first.costUsd, first.finalText], ["done", 0.062332, "ok"]);
  assert.deepEqual(first.usage, { inputTokens: 10, outputTokens: 2 });
  assert.deepEqual(await runTirion(options), { ...first, reused: true });
  assert.equal(fake.calls().length, 1);
  const args = fake.calls()[0]!.join(" ");
  for (const flag of [
    "--prompt fix it",
    "--access workspace",
    "--prompt-permission-mode fail-on-ask",
    "--deny-tool shell",
    "--shell-sandbox required",
    "--format result-json",
    "--timeout 60",
    "--max-model-requests 20",
    "--no-memory-auto-save",
  ]) {
    assert.ok(args.includes(flag), flag);
  }
  await runTirion({ ...options, prompt: "something else" });
  assert.equal(fake.calls().length, 2);
});

test("a wrong or unverifiable served model is refused", async (t) => {
  for (const [code, model] of [[0, "claude-haiku-4-5"], [1, "claude-haiku-4-5"], [75, "gpt-5"], [0, undefined]] as const) {
    const { options } = setup(t, { code, report: report(code, { usage: usage(model), final_text: "ok" }) });
    const result = await runTirion(options);
    assert.deepEqual([result.outcome, result.finalText], ["refused", null], `${code} ${model}`);
  }
});

test("exit codes and plan limits map to outcomes", async (t) => {
  const cases: [object, string][] = [
    [{ code: 1, report: report(1) }, "incomplete"],
    [{ code: 1, report: report(1, { exit_classification: "permission_fail" }) }, "permission-fail"],
    [{ code: 1, report: { exit_code: 1, usage: {}, model_steps: 0, error: "no home" } }, "incomplete"],
    [{ code: 75, report: { exit_code: 75, incomplete: { had_tool_successes: true } } }, "provider-unreachable"],
    [{ code: 143 }, "timeout"],
    [{ code: 1, report: report(1, { error: "You've hit your usage limit" }) }, "rate-limited"],
    [{ code: 1, stderr: "error: 429 Too Many Requests\n" }, "rate-limited"],
    [{ code: 1, report: report(1), stderr: "tool: grep rate limit\n" }, "incomplete"],
    [{ code: 0 }, "failed"],
    [{ code: 2 }, "failed"],
  ];
  for (const [state, outcome] of cases) {
    const result = await runTirion(setup(t, state).options);
    assert.equal(result.outcome, outcome, JSON.stringify(state));
    if (outcome === "provider-unreachable") {
      assert.deepEqual([result.hadToolSuccesses, result.costUsd, result.usage], [true, null, null]);
    }
  }
});

test("a hung run is killed with everything in its process group", async (t) => {
  const dir = tempDir(t);
  const pidFile = join(dir, "grandchild");
  const { options } = setup(t, { hang: pidFile });
  const result = await runTirion({ ...options, timeoutSec: 1, graceSec: 0 });
  assert.equal(result.outcome, "timeout");
  const pid = Number(readFileSync(pidFile, "utf8"));
  for (let i = 0; i < 100 && processStartTime(pid) !== undefined; i++) await sleep(20);
  assert.equal(processStartTime(pid), undefined);
});

test("a missing tirion executable rejects", async (t) => {
  const { options, dir } = setup(t, {});
  await assert.rejects(runTirion({ ...options, tirionBin: join(dir, "nope") }), /ENOENT/);
});
