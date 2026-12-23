import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { createGitHub } from "../src/github.ts";
import { fakeBin, tempDir } from "./fakes.ts";

const SHA = "a".repeat(40);
const repo = "me/pkg";

const GIT = `
const [, , command, ...rest] = args; // after -c core.hooksPath=/dev/null
if (command === "remote") exit(0, state.url + "\\n");
if (command === "rev-parse") exit(0, "${SHA}\\n");
if (command === "ls-remote") exit(0, state.remote ? state.remote + "\\trefs/heads/fix\\n" : "");
if (command === "push") {
  if (state.diverged) exit(1, "", "rejected: non-fast-forward");
  state.remote = rest[1].split(":")[0];
  exit(0);
}
exit(2);
`;

const GH = `
const command = args[1];
if (command === "list") exit(0, JSON.stringify(state.prs));
if (command === "create") {
  state.prs.push({ number: 1, url: "u", state: "OPEN", headRefOid: "${SHA}", headRefName: "fix", baseRefName: "main", isCrossRepository: false });
  exit(0);
}
if (args[0] === "api") exit(0);
if (command === "view") exit(0, JSON.stringify(state.prs[0]));
if (command === "merge") {
  if (state.blocked) exit(1, "", "merge blocked");
  state.prs[0].state = "MERGED";
  exit(0);
}
exit(2);
`;

function fakes(t: TestContext, git: object = {}, gh: object = {}) {
  const dir = tempDir(t);
  const gitFake = fakeBin(dir, "git", GIT, { url: "https://github.com/me/pkg.git", ...git });
  const ghFake = fakeBin(dir, "gh", GH, { prs: [], ...gh });
  const github = createGitHub({ owner: "me", gitBin: gitFake.path, ghBin: ghFake.path });
  return { dir, github, git: gitFake, gh: ghFake };
}

const ran = (calls: string[][], word: string) => calls.filter((args) => args.includes(word));
const open = (over: object = {}) => ({ number: 1, state: "OPEN", headRefOid: SHA, ...over });

test("refuses any repository or push remote the owner does not own", async (t) => {
  const { dir, github, git, gh } = fakes(t, { url: "git@github.com:upstream/pkg.git" });
  const upstream = "upstream/pkg";
  const pr = { head: "fix", base: "main", title: "t", body: "b" };
  await assert.rejects(github.ensurePullRequest({ repo: upstream, ...pr }), /not owned/);
  await assert.rejects(github.mergeOnce({ repo: upstream, number: 1, headSha: SHA }), /not owned/);
  await assert.rejects(github.pushOnce({ cwd: dir, repo: upstream, branch: "fix" }), /not owned/);
  await assert.rejects(github.pushOnce({ cwd: dir, repo, branch: "fix" }), /does not point at/);
  assert.equal(gh.calls().length, 0);
  assert.equal(ran(git.calls(), "push").length, 0);
});

test("pushOnce pushes once and never forces", async (t) => {
  const { dir, github, git } = fakes(t);
  const options = { cwd: dir, repo, branch: "fix" };
  assert.equal((await github.pushOnce(options)).status, "pushed");
  assert.equal((await github.pushOnce(options)).status, "already-pushed");
  const pushes = ran(git.calls(), "push").filter((args) => args[2] === "push");
  assert.equal(pushes.length, 1);
  assert.deepEqual(pushes[0]!.slice(2), ["push", "origin", `${SHA}:refs/heads/fix`]);
  await assert.rejects(github.pushOnce({ ...options, branch: "+fix" }), /unsafe branch/);

  const diverged = fakes(t, { diverged: true, remote: "b".repeat(40) });
  await assert.rejects(diverged.github.pushOnce({ ...options, cwd: diverged.dir }), /^Error: push of fix failed: git said: rejected: non-fast-forward \(exit 1\)$/);
});

test("ensurePullRequest looks up by head branch before creating", async (t) => {
  const { github, gh } = fakes(t);
  const options = { repo, head: "fix", base: "main", title: "t", body: "b" };
  assert.equal((await github.ensurePullRequest(options)).created, true);
  assert.equal((await github.ensurePullRequest(options)).created, false);
  assert.equal(ran(gh.calls(), "create").length, 1);
  assert.equal(gh.calls()[0]![1], "list");
});

test("an open pull request with another body is updated, an equal or closed one is not", async (t) => {
  const options = { repo, head: "fix", base: "main", title: "t", body: "new" };
  const found = { headRefName: "fix", baseRefName: "main", isCrossRepository: false };
  for (const [over, edits] of [[{ body: "old" }, 1], [{ body: "new" }, 0], [{ body: "old", state: "CLOSED" }, 0]] as const) {
    const { github, gh } = fakes(t, {}, { prs: [open({ ...found, ...over })] });
    await github.ensurePullRequest(options);
    const calls = ran(gh.calls(), "api");
    assert.equal(calls.length, edits, JSON.stringify(over));
    if (edits) assert.deepEqual(calls[0]!.slice(1), ["--method", "PATCH", "repos/me/pkg/pulls/1", "-f", "body=new"]);
  }
});

test("mergeOnce merges only the exact head, once", async (t) => {
  const { github, gh } = fakes(t, {}, { prs: [open()] });
  const options = { repo, number: 1, headSha: SHA };
  assert.equal((await github.mergeOnce({ ...options, headSha: "b".repeat(40) })).status, "refused");
  assert.equal(ran(gh.calls(), "merge").length, 0);
  assert.equal((await github.mergeOnce(options)).status, "merged");
  assert.equal((await github.mergeOnce(options)).status, "already-merged");
  const merges = ran(gh.calls(), "merge");
  assert.equal(merges.length, 1);
  assert.deepEqual(merges[0]!.slice(-2), ["--match-head-commit", SHA]);

  const blocked = fakes(t, {}, { prs: [open()], blocked: true });
  assert.deepEqual(await blocked.github.mergeOnce(options), { status: "unknown", reason: "merge blocked" });
  const closed = fakes(t, {}, { prs: [open({ state: "CLOSED" })] });
  assert.equal((await closed.github.mergeOnce(options)).status, "refused");
});

// Local operations are checked against real git, which a fake could not validate.
test("ensureWorktree and commitOnce are idempotent with real git", async (t) => {
  const dir = tempDir(t);
  const repoDir = join(dir, "repo");
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git(dir, "init", "-q", "-b", "main", repoDir);
  git(repoDir, "config", "user.name", "test");
  git(repoDir, "config", "user.email", "test@example.invalid");
  git(repoDir, "config", "commit.gpgsign", "false");
  git(repoDir, "commit", "-q", "--allow-empty", "-m", "base");

  const github = createGitHub({ owner: "me" });
  const tree = { repoDir, dir: join(dir, "tree"), branch: "fix", base: "main" };
  assert.equal((await github.ensureWorktree(tree)).created, true);
  assert.equal((await github.ensureWorktree(tree)).created, false);
  await assert.rejects(github.ensureWorktree({ ...tree, branch: "other" }), /different branch/);

  const commit = { cwd: tree.dir, jobId: "job-1", message: "fix it" };
  assert.equal((await github.commitOnce(commit)).status, "nothing-to-commit");
  writeFileSync(join(tree.dir, "file.txt"), "x\n");
  const first = await github.commitOnce(commit);
  assert.equal(first.status, "committed");
  writeFileSync(join(tree.dir, "later.txt"), "y\n");
  assert.deepEqual(await github.commitOnce(commit), { status: "exists", sha: first.sha });
  assert.equal((await github.commitOnce({ ...commit, jobId: "job" })).status, "committed");
});
