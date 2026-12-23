// Idempotent git and gh operations. Arguments are passed as arrays, never through a shell.
import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { assertSafeId } from "./log.ts";

export interface GitHubOptions {
  /** The only account whose repositories may be pushed to, opened against or merged in. */
  owner: string;
  gitBin?: string;
  ghBin?: string;
}

export interface PullRequest {
  number: number;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  headRefOid: string;
  headRefName: string;
  baseRefName: string;
  isCrossRepository: boolean;
  body?: string;
}

export type MergeResult =
  | { status: "merged" | "already-merged" }
  | { status: "refused" | "unknown"; reason: string };

interface Output {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs a program; resolves with its exit code and rejects only if it did not exit normally. */
function exec(bin: string, args: string[], cwd?: string): Promise<Output> {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" };
  return new Promise((done, fail) => {
    execFile(bin, args, { cwd, env, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") return fail(error);
      done({ code: error ? (error.code as number) : 0, stdout, stderr });
    });
  });
}

export async function succeed(bin: string, args: string[], cwd?: string): Promise<string> {
  const { code, stdout, stderr } = await exec(bin, args, cwd);
  if (code !== 0) throw new Error(`${bin} ${args.join(" ")} exited ${code}: ${stderr.trim()}`);
  return stdout.trim();
}

/** Git's reason on one line, without its advice. */
const gitReason = (stderr: string): string =>
  stderr.split("\n").filter((line) => !line.startsWith("hint:")).join(" ").replace(/\s+/g, " ").trim();

function assertBranch(branch: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch) || branch.includes("..")) {
    throw new Error(`unsafe branch name: ${JSON.stringify(branch)}`);
  }
}

const GITHUB_URL = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([^/]+\/[^/]+?)(?:\.git)?\/?$/;

const canonical = (path: string) => (existsSync(path) ? realpathSync(path) : resolve(path));

export function createGitHub({ owner, gitBin = "git", ghBin = "gh" }: GitHubOptions) {
  if (!owner) throw new Error("a repository owner must be configured");
  // Hooks in a target package's checkout are untrusted code, so none run.
  const git = (cwd: string, ...args: string[]) => succeed(gitBin, ["-c", "core.hooksPath=/dev/null", ...args], cwd);
  const gitCode = async (cwd: string, ...args: string[]) => (await exec(gitBin, args, cwd)).code;

  function assertOwned(repo: string): void {
    const [repoOwner, name, ...rest] = repo.split("/");
    const valid = /^[A-Za-z0-9_.-]+$/;
    if (rest.length || !name || !valid.test(name) || repoOwner?.toLowerCase() !== owner.toLowerCase()) {
      throw new Error(`refusing repository not owned by ${owner}: ${JSON.stringify(repo)}`);
    }
  }

  /** Every push URL of the remote must be exactly the owned repository on github.com. */
  async function assertRemote(cwd: string, remote: string, repo: string): Promise<void> {
    assertOwned(repo);
    assertBranch(remote);
    const urls = (await git(cwd, "remote", "get-url", "--push", "--all", remote)).split("\n");
    for (const url of urls) {
      if (GITHUB_URL.exec(url)?.[1]?.toLowerCase() !== repo.toLowerCase()) {
        throw new Error(`refusing to push: remote ${remote} does not point at ${repo}`);
      }
    }
  }

  async function ensureWorktree(options: { repoDir: string; dir: string; branch: string; base: string }) {
    const { repoDir, branch, base } = options;
    assertBranch(branch);
    assertBranch(base);
    const dir = resolve(options.dir);
    await git(repoDir, "worktree", "prune");
    const listing = await git(repoDir, "worktree", "list", "--porcelain");
    const entry = listing.split("\n\n").find((block) => {
      const path = block.split("\n")[0]!.slice("worktree ".length);
      return canonical(path) === canonical(dir);
    });
    if (entry !== undefined) {
      if (!entry.split("\n").includes(`branch refs/heads/${branch}`)) {
        throw new Error(`worktree ${dir} exists on a different branch than ${branch}`);
      }
      return { dir, created: false };
    }
    const known = (await gitCode(repoDir, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)) === 0;
    const target = known ? [dir, branch] : ["-b", branch, dir, base];
    await git(repoDir, "worktree", "add", ...target);
    return { dir, created: true };
  }

  async function commitOnce(options: { cwd: string; jobId: string; message: string }) {
    const { cwd, jobId, message } = options;
    assertSafeId(jobId);
    const trailer = `RangeProof-Job: ${jobId}`;
    const found = await git(cwd, "log", "--format=%H", "--max-count=1", `--grep=^${trailer}$`, "HEAD");
    if (found) return { status: "exists" as const, sha: found };
    await git(cwd, "add", "--all");
    const staged = await gitCode(cwd, "diff", "--cached", "--quiet");
    if (staged === 0) return { status: "nothing-to-commit" as const };
    if (staged !== 1) throw new Error(`git diff --cached failed with ${staged}`);
    await git(cwd, "commit", "-m", message, "-m", trailer);
    return { status: "committed" as const, sha: await git(cwd, "rev-parse", "HEAD") };
  }

  /** Pushes HEAD to the branch unless it is already there. A diverged remote makes the push fail. */
  async function pushOnce(options: { cwd: string; repo: string; branch: string; remote?: string }) {
    const { cwd, repo, branch, remote = "origin" } = options;
    assertBranch(branch);
    await assertRemote(cwd, remote, repo);
    const ref = `refs/heads/${branch}`;
    const sha = await git(cwd, "rev-parse", "HEAD");
    const remoteSha = async () => (await git(cwd, "ls-remote", remote, ref)).split("\t")[0];
    if ((await remoteSha()) === sha) return { status: "already-pushed" as const, sha };
    const push = await exec(gitBin, ["-c", "core.hooksPath=/dev/null", "push", remote, `${sha}:${ref}`], cwd);
    // The reason goes first, so a shortened log or report line still carries it.
    if (push.code !== 0) {
      throw new Error(`push of ${branch} failed: git said: ${gitReason(push.stderr) || "nothing"} (exit ${push.code})`);
    }
    if ((await remoteSha()) !== sha) throw new Error(`push of ${branch} could not be confirmed`);
    return { status: "pushed" as const, sha };
  }

  async function findPullRequest(repo: string, head: string, base: string): Promise<PullRequest | undefined> {
    const fields = "number,url,state,headRefOid,headRefName,baseRefName,isCrossRepository,body";
    const out = await succeed(ghBin, ["pr", "list", "--repo", repo, "--head", head, "--state", "all", "--json", fields]);
    const matches = (JSON.parse(out) as PullRequest[]).filter(
      (pr) => pr.headRefName === head && pr.baseRefName === base && !pr.isCrossRepository,
    );
    return matches.find((pr) => pr.state === "OPEN") ?? matches[0];
  }

  /** An open pull request of an earlier round gets this round's body; an equal body is left alone. */
  async function refreshBody(repo: string, { number, state, body }: PullRequest, wanted: string): Promise<void> {
    if (state !== "OPEN" || body === undefined || body === wanted) return;
    await succeed(ghBin, ["api", "--method", "PATCH", `repos/${repo}/pulls/${number}`, "-f", `body=${wanted}`]);
  }

  /** Looks up by head branch first; a closed pull request is returned as such, never replaced. */
  async function ensurePullRequest(options: { repo: string; head: string; base: string; title: string; body: string }) {
    const { repo, head, base, title, body } = options;
    assertOwned(repo);
    assertBranch(head);
    assertBranch(base);
    const existing = await findPullRequest(repo, head, base);
    if (existing) {
      await refreshBody(repo, existing, body);
      return { created: false, pullRequest: existing };
    }
    const args = ["pr", "create", "--repo", repo, "--head", head, "--base", base, "--title", title, "--body", body];
    const result = await exec(ghBin, args);
    // Look again even after a failure: the request may have been created before the error.
    const pullRequest = await findPullRequest(repo, head, base);
    if (!pullRequest) throw new Error(`pull request was not created: ${result.stderr.trim()}`);
    return { created: result.code === 0, pullRequest };
  }

  async function viewPullRequest(repo: string, number: number) {
    const args = ["pr", "view", String(number), "--repo", repo, "--json", "state,headRefOid"];
    return JSON.parse(await succeed(ghBin, args)) as Pick<PullRequest, "state" | "headRefOid">;
  }

  /** Merges only the given head commit. The caller must have a passing gate for that sha. */
  async function mergeOnce(options: { repo: string; number: number; headSha: string }): Promise<MergeResult> {
    const { repo, number, headSha } = options;
    assertOwned(repo);
    if (!/^[0-9a-f]{40}$/.test(headSha)) return { status: "refused", reason: "a full head sha is required" };
    const before = await viewPullRequest(repo, number);
    if (before.headRefOid !== headSha) {
      return { status: "refused", reason: `head is ${before.headRefOid}, not ${headSha}` };
    }
    if (before.state === "MERGED") return { status: "already-merged" };
    if (before.state !== "OPEN") return { status: "refused", reason: `pull request is ${before.state}` };
    const args = ["pr", "merge", String(number), "--repo", repo, "--merge", "--match-head-commit", headSha];
    const result = await exec(ghBin, args);
    const after = await viewPullRequest(repo, number);
    if (after.state === "MERGED" && after.headRefOid === headSha) return { status: "merged" };
    return { status: "unknown", reason: result.stderr.trim() || `pull request is still ${after.state}` };
  }

  return { ensureWorktree, commitOnce, pushOnce, ensurePullRequest, mergeOnce };
}
