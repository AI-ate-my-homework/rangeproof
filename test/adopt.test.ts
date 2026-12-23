import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { findEarlier } from "../src/crew/adopt.ts";
import { pullBody } from "../src/crew/pull.ts";
import { buildReport } from "../src/report.ts";
import { openFacts } from "../src/store/facts.ts";
import type { Target } from "../src/targets.ts";
import { fakeBin, tempDir } from "./fakes.ts";

const URL = "https://github.com/me/pkg.git";
const target = { name: "pkg", forkRepo: "me/pkg", peerName: "eslint", baseBranch: "main" } as Target;

/** A real local repository standing in for the fork; only its address is substituted. */
function fork(t: TestContext) {
  const dir = tempDir(t);
  const remote = join(dir, "seed");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], {
      cwd: remote,
      encoding: "utf8",
    }).trim();
  execFileSync("git", ["init", "-q", "-b", "main", remote]);
  const commit = (name: string, ...trailer: string[]) => {
    writeFileSync(join(remote, name), name);
    git("add", "--all");
    git("commit", "-q", "-m", name, ...trailer.flatMap((job) => ["-m", `RangeProof-Job: ${job}`]));
    return git("rev-parse", "HEAD");
  };
  const gitFake = fakeBin(dir, "git", `
const real = args.map((arg) => (arg === ${JSON.stringify(URL)} ? ${JSON.stringify(remote)} : arg));
const result = require("node:child_process").spawnSync("git", real, { stdio: "inherit" });
process.exit(result.status ?? 1);
`);
  const crew = { runDir: join(dir, "run"), config: { owner: "me", gitBin: gitFake.path } };
  const branch = (name: string, ...jobs: string[]) => {
    git("checkout", "-q", "-b", name, "main");
    const shas = jobs.map((job, index) => commit(`${name.replaceAll("/", "_")}-${index}`, job));
    git("checkout", "-q", "main");
    return shas.at(-1)!;
  };
  return { base: commit("base"), commit, branch, find: (base: string) => findEarlier(crew, target, "job", base) };
}

test("with no earlier branch the job keeps its own name", async (t) => {
  const { base, find, branch } = fork(t);
  branch("rangeproof/job-other", "job-other-r1");
  assert.deepEqual(await find(base), { summary: "no earlier branch for this job", branch: "rangeproof/job" });
});

test("work on the current base is adopted, newest round first", async (t) => {
  const { base, find, branch } = fork(t);
  branch("rangeproof/job", "job-r1");
  const sha = branch("rangeproof/job-r2", "job-r1", "job-r2");
  const found = await find(base);
  assert.deepEqual(found.head, { name: "rangeproof/job-r2", sha });
  assert.equal(found.branch, "rangeproof/job-r3");
  assert.match(found.summary, /adopted from an earlier night/);
});

test("a stale base or a commit that is not this job's is never adopted", async (t) => {
  const stale = fork(t);
  stale.branch("rangeproof/job", "job-r1");
  const moved = stale.commit("moved");
  const found = await stale.find(moved);
  assert.equal(found.head, undefined);
  assert.equal(found.branch, "rangeproof/job-r2");

  const foreign = fork(t);
  foreign.branch("rangeproof/job", "another-r1");
  assert.equal((await foreign.find(foreign.base)).head, undefined);
  assert.equal((await foreign.find(foreign.base)).branch, "rangeproof/job-r2");
});

test("adopted work is never presented as this run's fix", (t) => {
  const facts = openFacts(tempDir(t));
  t.after(() => facts.close());
  const input = { version: "10", base: "b", probeId: "p", cause: { api: "a", message: "m", sites: [] } };
  facts.add({ id: "job", kind: "fix", target: "pkg", input });
  const sha = "a".repeat(40);
  facts.set("job", "adopt", { summary: "s", branch: "rangeproof/job-r2", head: { name: "rangeproof/job", sha } });
  facts.set("job", "commit-0", { summary: "s", sha });
  facts.set("job", "pr-0", { number: 1, url: "https://pull/1" });
  facts.end("job", "merged", "https://pull/1");

  const report = () =>
    buildReport({ runId: "r", facts, log: [], targets: [target], spent: { runs: 0, usd: 0 }, sonarBaseUrl: "https://s" });
  assert.match(report(), /1 fix\(es\) merged \(1 adopted from an earlier night, not fixed in this run\)/);
  assert.match(report(), /merged\. Pull request: https:\/\/pull\/1.*Adopted from an earlier night/);

  const crew = { facts, config: { runId: "r" } } as Parameters<typeof pullBody>[0];
  const body = pullBody(crew, facts.job("job")!, target, 0);
  assert.match(body, new RegExp(`Adopted from an earlier night: commit ${sha} was not written in this run`));
  assert.doesNotMatch(body, /written by Tirion/);

  facts.set("job", "rejected-0", { reasons: ["verification failed"], issues: [] });
  assert.match(report(), /earlier night's commit .* was rejected and not used: verification failed/);
  assert.doesNotMatch(report(), /adopted from an earlier night, not fixed/);
});
