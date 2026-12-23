import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { openCrew } from "../src/crew/context.ts";
import { tirionLimits } from "../src/crew/fix.ts";
import { minorReleases } from "../src/crew/scout.ts";
import { isolatedFails, judge, queuePatchSweeps, queueSweeps, type SweepInput, type SweepStatus } from "../src/crew/sweep.ts";
import { satisfies } from "../src/semver.ts";
import { type Job, openFacts } from "../src/store/facts.ts";
import { provenRun, sweepSection } from "../src/sweepReport.ts";
import type { Target } from "../src/targets.ts";
import { fakeBin, tempDir } from "./fakes.ts";

const releases = ["9.2.0", "9.1.0", "9.0.0", "8.1.0", "8.0.0"].map((version) => ({ version }));
const child = fileURLToPath(new URL("./fixtures/sweep-child.ts", import.meta.url));
const lines = (path: string) => readFileSync(path, "utf8").trim().split("\n");

function addSweep(dir: string): void {
  const facts = openFacts(join(dir, "state", "sweep-test"));
  facts.add({ id: "sweep-pkg-aaaaaaaa", kind: "sweep", target: "pkg", input: { base: "a".repeat(40), releases } });
  facts.close();
}

test("a sweep killed mid-release neither repeats nor skips a release", async (t) => {
  const dir = tempDir(t);
  const git = fakeBin(dir, "git", `exit(0, "${"a".repeat(40)}\\trefs/heads/main\\n");`);
  addSweep(dir);
  const args = [child, dir, git.path, "9.0.0"];
  const first = spawn(process.execPath, args, { stdio: "ignore" });
  t.after(() => first.kill("SIGKILL"));
  const closed = once(first, "close");
  const deadline = Date.now() + 120_000;
  while (!existsSync(join(dir, "hung")) && first.exitCode === null && Date.now() < deadline) await sleep(25);
  assert.ok(existsSync(join(dir, "hung")), "the sweep never reached 9.0.0");
  first.kill("SIGKILL");
  await closed;
  // Baseline 8, then newest first up to the kill.
  assert.deepEqual(lines(join(dir, "tested")), ["8", "9.2.0", "9.1.0"]);

  const again = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 120_000 });
  assert.equal(again.status, 0, again.stderr);
  // 9.1.0 is the one isolated failure, so it alone is run a second time, after every release was tried.
  assert.deepEqual(lines(join(dir, "tested")), ["8", "9.2.0", "9.1.0", "9.0.0", "8.1.0", "8.0.0", "9.1.0"]);

  const facts = openFacts(join(dir, "state", "sweep-test"));
  t.after(() => facts.close());
  assert.equal(facts.job("sweep-pkg-aaaaaaaa")!.status, "done");
  const details: string[] = [];
  const section = sweepSection(facts, [{ name: "pkg", peerName: "eslint" } as Target], details);
  const report = [...section, ...details].join("\n");
  assert.match(report, /5 listed, 5 tested, 4 passed, 1 failed/);
  assert.match(report, /Proven range: 8\.0\.0 to 9\.0\.0/);
  assert.match(report, /Gaps: fail: 9\.1\.0/);
  assert.match(report, /Finding: 9\.1\.0 is fail/);
  assert.match(report, /Declared range: unknown/);
  assert.doesNotMatch(report, /Suggestion/);
});

test("an unswept or untested release is never counted as passing", (t) => {
  const dir = tempDir(t);
  addSweep(dir);
  const facts = openFacts(join(dir, "state", "sweep-test"));
  t.after(() => facts.close());
  const id = "sweep-pkg-aaaaaaaa";
  facts.set(id, "baseline", { declared: "^8.0.0" });
  facts.set(id, "v9_2_0", { version: "9.2.0", status: "pass", note: "" });
  const targets = [{ name: "pkg", peerName: "eslint" }, { name: "other", peerName: "eslint" }] as Target[];
  const details: string[] = [];
  const report = [...sweepSection(facts, targets, details), ...details].join("\n");
  assert.match(report, /unfinished/);
  assert.match(report, /1 tested, 1 passed, 0 failed.*4 untested/);
  assert.match(report, /untested: 8\.0\.0, 8\.1\.0, 9\.0\.0, 9\.1\.0/);
  assert.match(report, /Suggestion for a human.*`>=9\.2\.0 <9\.3\.0`/);
  assert.match(report, /Not swept, so the range is unknown: other\./);
});

test("a patch sweep adds to the proven range, keeps its own counts and breaks it only when tested", (t) => {
  const facts = openFacts(tempDir(t));
  t.after(() => facts.close());
  const base = "a".repeat(40);
  const add = (id: string, kind: "sweep" | "patch", versions: string[]) =>
    facts.add({ id, kind, target: "pkg", input: { base, releases: versions.map((version) => ({ version })) } });
  const result = (id: string, version: string, status: SweepStatus) =>
    facts.set(id, `v${version.replaceAll(".", "_")}`, { version, status, note: "" });
  add("s", "sweep", ["9.1.1", "9.0.0"]);
  add("p", "patch", ["9.1.0", "8.0.0"]);
  result("s", "9.1.1", "pass");
  result("s", "9.0.0", "pass");
  const read = () => {
    const details: string[] = [];
    return [...sweepSection(facts, [{ name: "pkg", peerName: "eslint" } as Target], details), ...details].join("\n");
  };
  // Untested patches do not shrink what the first pass showed, and are listed as gaps.
  assert.match(read(), /Proven range: 9\.0\.0 to 9\.1\.1/);
  assert.match(read(), /untested: 8\.0\.0, 9\.1\.0/);
  result("p", "9.1.0", "fail");
  assert.match(read(), /Proven range: 9\.1\.1 to 9\.1\.1/);
  assert.match(read(), /First pass.*2 listed, 2 tested, 2 passed/);
  assert.match(read(), /Patch pass.*2 listed, 1 tested, 0 passed, 1 failed/);
});

test("proven runs and isolated failures", () => {
  const entry = (version: string, status: SweepStatus) => ({ version, status });
  const run = provenRun([entry("1", "pass"), entry("2", "fail"), entry("3", "pass"), entry("4", "pass"), entry("5", "tooling")]);
  assert.deepEqual(run, ["3", "4"]);
  assert.deepEqual(isolatedFails(["fail", "pass", "fail", "pass", "fail", "fail"]), [0, 2]);
  assert.deepEqual(isolatedFails(["fail"]), []);
});

test("a release is judged against the baseline of the same commit", () => {
  const report = (passed: boolean, message = "", stack = "") =>
    ({ kind: "report" as const, results: [{ testId: "t", passed, message, stack }] });
  const grid = { summary: "", flaky: [], sourceFiles: [], runs: [{ version: "8", result: report(true) }] };
  const status = (result: Parameters<typeof judge>[1]["result"]) => judge(grid, { version: "9.0.0", result }).status;
  assert.equal(status(report(true)), "pass");
  assert.equal(status(report(false, "boom")), "fail");
  assert.equal(status(report(false, "Invalid error property name 'type'.")), "tooling");
  assert.equal(status({ kind: "crash", reason: "r", message: "m", stack: "" }), "fail");
  assert.equal(status({ kind: "install-failure", message: "ERESOLVE" }), "install-failure");
});

test("engines ranges are honoured, and an unreadable one is unknown", () => {
  const eslint = "^18.18.0 || ^20.9.0 || >=21.1.0";
  assert.equal(satisfies("22.18.0", eslint), true);
  assert.equal(satisfies("20.8.0", eslint), false);
  assert.equal(satisfies("22.18.0", "^10.12.0 || >=12.0.0"), true);
  assert.equal(satisfies("8.57.1", "8.x"), true);
  assert.equal(satisfies("9.0.0", ">= 4 <9"), false);
  assert.equal(satisfies("9.3.0", "~9.2"), false);
  assert.equal(satisfies("22.18.0", "18 - 20"), undefined);
});

test("the newest patch of each stable minor, newest first, up to the latest release", async (t) => {
  const versions = Object.fromEntries(
    ["7.9.0", "8.0.0", "8.0.1", "8.1.0", "9.0.0-rc.0", "9.0.0", "10.0.0"].map((v) => [v, { engines: { node: ">=18" } }]),
  );
  const server = createServer((_request, response) => response.end(JSON.stringify({ "dist-tags": { latest: "9.0.0" }, versions })));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const found = await minorReleases(url, "eslint", 8);
  assert.deepEqual(found.map((release) => release.version), ["9.0.0", "8.1.0", "8.0.1"]);
  assert.equal(found[0]!.node, ">=18");
});

test("a patch sweep is queued only after a finished first pass, over every other release", async (t) => {
  const dir = tempDir(t);
  const git = fakeBin(dir, "git", `exit(0, "${"a".repeat(40)}\\trefs/heads/main\\n");`);
  const versions = Object.fromEntries(["7.9.0", "8.0.0", "8.0.1", "9.0.0", "9.0.1", "9.1.0-rc.0"].map((v) => [v, {}]));
  const server = createServer((_request, response) => response.end(JSON.stringify({ "dist-tags": { latest: "9.0.1" }, versions })));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const registryUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const target = { name: "pkg", forkRepo: "me/pkg", baseBranch: "main", peerName: "eslint", baselineVersions: ["8"] } as Target;
  const crew = openCrew({
    runId: "r", stateDir: join(dir, "state"), logDir: join(dir, "runs"), targets: [target], owner: "me", gitBin: git.path,
    maxRuns: 1, maxUsd: 1, reserveUsdPerRun: 1, sonarBaseUrl: registryUrl, registryUrl, tirionTimeoutSec: 1, tirionMaxRequests: 1,
  });
  t.after(() => crew.facts.close());
  await queueSweeps(crew);
  await queuePatchSweeps(crew);
  assert.deepEqual(crew.facts.jobs().map((job) => job.kind), ["sweep"]);
  crew.facts.end("sweep-pkg-aaaaaaaa", "done", "swept");
  await queuePatchSweeps(crew);
  await queuePatchSweeps(crew);
  const patch = crew.facts.next() as Job<SweepInput>;
  assert.equal(patch.id, "patch-pkg-aaaaaaaa");
  assert.deepEqual(patch.input.releases.map((release) => release.version), ["9.0.0", "8.0.0"]);
  crew.facts.add({ id: "later", kind: "sweep", target: "pkg", input: {} });
  assert.equal(crew.facts.next()!.id, "later");
  assert.equal(crew.facts.jobs().length, 3);
});

test("probes run first, then the smallest fix, then sweeps", (t) => {
  const facts = openFacts(tempDir(t));
  t.after(() => facts.close());
  const add = (id: string, kind: "probe" | "fix" | "sweep", size?: number) => facts.add({ id, kind, target: "t", input: { size } });
  add("sweep", "sweep");
  add("big", "fix", 40);
  add("small", "fix", 1);
  add("probe", "probe");
  const order: string[] = [];
  for (let job = facts.next(); job; job = facts.next()) {
    order.push(job.id);
    facts.end(job.id, "done", "");
  }
  assert.deepEqual(order, ["probe", "small", "big", "sweep"]);
});

test("Tirion's limits grow with the number of files, up to a ceiling", () => {
  const limits = (files: number, testIds = ["t"]) => {
    const sites = Array.from({ length: files }, (_, index) => ({ file: `lib/${index}.js`, line: 1, count: 1 }));
    const cause = { api: "a", message: "m", frame: sites[0]!, sites, count: files, testIds, versions: ["10"] };
    return tirionLimits(cause, { tirionTimeoutSec: 1800, tirionMaxRequests: 60 });
  };
  assert.deepEqual(limits(1), { timeoutSec: 1800, maxModelRequests: 60 });
  assert.deepEqual(limits(11), { timeoutSec: 2250, maxModelRequests: 100 });
  assert.deepEqual(limits(500), { timeoutSec: 5400, maxModelRequests: 400 });
  assert.deepEqual(limits(1, [""]), { timeoutSec: 2700, maxModelRequests: 140 });
});
