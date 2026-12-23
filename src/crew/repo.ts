// Checkouts of our forks. Package code is never run inside a git checkout, only in copies of one.
import { cpSync, existsSync, lstatSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { succeed } from "../github.ts";
import type { Target } from "../targets.ts";
import type { FileChange } from "../verify.ts";
import type { Crew } from "./context.ts";

function git(crew: Crew, cwd: string | undefined, ...args: string[]): Promise<string> {
  return succeed(crew.config.gitBin ?? "git", ["-c", "core.hooksPath=/dev/null", ...args], cwd);
}

function forkUrl(crew: Crew, { forkRepo }: Target): string {
  if (forkRepo.split("/")[0]!.toLowerCase() !== crew.config.owner.toLowerCase()) {
    throw new Error(`refusing fork not owned by ${crew.config.owner}: ${forkRepo}`);
  }
  return `https://github.com/${forkRepo}.git`;
}

/** The fork's current base commit. */
export async function forkHead(crew: Crew, target: Target): Promise<string> {
  const line = await git(crew, undefined, "ls-remote", forkUrl(crew, target), `refs/heads/${target.baseBranch}`);
  const sha = line.split("\t")[0] ?? "";
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`no branch ${target.baseBranch} on ${target.forkRepo}`);
  return sha;
}

export async function ensureClone(crew: Crew, target: Target, sha: string): Promise<string> {
  const dir = resolve(crew.runDir, "repos", target.name);
  if (!existsSync(dir)) {
    const partial = `${dir}.partial`;
    rmSync(partial, { recursive: true, force: true }); // a clone cut short by a kill
    await git(crew, undefined, "clone", "--no-checkout", forkUrl(crew, target), partial);
    renameSync(partial, dir);
  }
  const known = await git(crew, dir, "cat-file", "-e", `${sha}^{commit}`).then(() => true, () => false);
  if (!known) await git(crew, dir, "fetch", "origin", target.baseBranch);
  return dir;
}

/** A read-only checkout of one commit. A half-made one is made again. */
export async function ensureSnapshot(crew: Crew, target: Target, sha: string): Promise<string> {
  const repo = await ensureClone(crew, target, sha);
  const dir = resolve(crew.runDir, "snapshots", `${target.name}-${sha.slice(0, 12)}`);
  if (existsSync(`${dir}.ready`)) return dir;
  const partial = `${dir}.partial`;
  rmSync(partial, { recursive: true, force: true });
  await git(crew, repo, "worktree", "prune");
  await git(crew, repo, "worktree", "add", "--force", "--detach", partial, sha);
  rmSync(dir, { recursive: true, force: true });
  copyTree(partial, dir);
  writeFileSync(`${dir}.ready`, `${sha}\n`);
  rmSync(partial, { recursive: true, force: true });
  return dir;
}

export function copyTree(from: string, to: string): void {
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true, verbatimSymlinks: true, filter: (path) => basename(path) !== ".git" });
}

/** Drops uncommitted edits, so a new Tirion run never starts from another run's half-made ones. */
export async function resetWorktree(crew: Crew, dir: string): Promise<void> {
  await git(crew, dir, "reset", "--hard", "HEAD");
  await git(crew, dir, "clean", "-fd");
}

/** A symlink reads as its target, so a package cannot point us at a file of ours. */
function content(path: string): string | null {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  return stat.isSymbolicLink() ? readlinkSync(path) : readFileSync(path, "utf8");
}

/** Everything the worktree changes relative to base, committed or not. */
export async function changesSince(crew: Crew, dir: string, base: string): Promise<FileChange[]> {
  await git(crew, dir, "add", "--all");
  const names = await git(crew, dir, "diff", "--cached", "--name-only", "--no-renames", "-z", base);
  const changes: FileChange[] = [];
  for (const path of names.split("\0").filter(Boolean)) {
    const existed = await git(crew, dir, "ls-tree", base, "--", path);
    const before = existed ? await git(crew, dir, "show", `${base}:${path}`) : null;
    changes.push({ path, before, after: content(join(dir, path)) });
  }
  return changes;
}
