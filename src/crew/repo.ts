// Checkouts of our forks. Package code is never run inside a git checkout, only in copies of one.
import { cpSync, existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { succeed } from "../github.ts";
import { isTestPath } from "../classify.ts";
import { isBranchName, type Target } from "../targets.ts";
import type { FileChange } from "../verify.ts";

/** What a checkout needs of a Crew, so the read-only probe can use one without a budget or a facts store. */
export interface Checkouts {
  runDir: string;
  config: { owner: string; gitBin?: string };
}

function git(crew: Checkouts, cwd: string | undefined, ...args: string[]): Promise<string> {
  return succeed(crew.config.gitBin ?? "git", ["-c", "core.hooksPath=/dev/null", ...args], cwd);
}

function forkUrl(crew: Checkouts, { forkRepo }: Target): string {
  if (forkRepo.split("/")[0]!.toLowerCase() !== crew.config.owner.toLowerCase()) {
    throw new Error(`refusing fork not owned by ${crew.config.owner}: ${forkRepo}`);
  }
  return `https://github.com/${forkRepo}.git`;
}

/** The configured base branch, or else the one the fork's HEAD names; throws rather than guess. */
export async function forkBranch(crew: Checkouts, target: Target): Promise<string> {
  if (target.baseBranch !== undefined) return target.baseBranch;
  const listing = await git(crew, undefined, "ls-remote", "--symref", forkUrl(crew, target), "HEAD");
  const branch = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(listing)?.[1];
  if (!branch || !isBranchName(branch)) throw new Error(`cannot tell the default branch of ${target.forkRepo}`);
  return branch;
}

/** The fork's current base commit. */
export async function forkHead(crew: Checkouts, target: Target): Promise<string> {
  const branch = await forkBranch(crew, target);
  const line = await git(crew, undefined, "ls-remote", forkUrl(crew, target), `refs/heads/${branch}`);
  const sha = line.split("\t")[0] ?? "";
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`no branch ${branch} on ${target.forkRepo}`);
  return sha;
}

export async function ensureClone(crew: Checkouts, target: Target, sha: string): Promise<string> {
  const dir = resolve(crew.runDir, "repos", target.name);
  if (!existsSync(dir)) {
    const partial = `${dir}.partial`;
    rmSync(partial, { recursive: true, force: true }); // a clone cut short by a kill
    await git(crew, undefined, "clone", "--no-checkout", forkUrl(crew, target), partial);
    renameSync(partial, dir);
  }
  const known = await git(crew, dir, "cat-file", "-e", `${sha}^{commit}`).then(() => true, () => false);
  if (!known) await git(crew, dir, "fetch", "origin", await forkBranch(crew, target));
  return dir;
}

/** A read-only checkout of one commit. A half-made one is made again. */
export async function ensureSnapshot(crew: Checkouts, target: Target, sha: string): Promise<string> {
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

/** The package's own source files, relative to `root`; symlinks and tests are left out. */
export function listSourceFiles(root: string, folder = ""): string[] {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = folder ? `${folder}/${entry.name}` : entry.name;
    if (entry.name === "node_modules" || entry.name.startsWith(".")) return [];
    if (entry.isDirectory()) return listSourceFiles(root, path);
    return entry.isFile() && /\.[cm]?[jt]sx?$/.test(path) && !isTestPath(path) ? [path] : [];
  });
}

export interface RemoteBranch {
  name: string;
  sha: string;
}

/** The fork's branches matching the patterns, read live. A failed listing throws; it never reads as "none". */
export async function forkBranches(crew: Checkouts, target: Target, patterns: string[]): Promise<RemoteBranch[]> {
  const refs = patterns.map((pattern) => `refs/heads/${pattern}`);
  const listing = await git(crew, undefined, "ls-remote", forkUrl(crew, target), ...refs);
  return listing.split("\n").filter(Boolean).map((line) => {
    const [sha = "", ref = ""] = line.split("\t");
    return { name: ref.slice("refs/heads/".length), sha };
  });
}

/**
 * True if the branch head is nothing but this job's commits on top of exactly `base`: each carries a
 * `RangeProof-Job: <jobId>-r<round>` trailer, and `base` is in its history.
 */
export async function isJobWork(crew: Checkouts, repo: string, base: string, branch: RemoteBranch, jobId: string): Promise<boolean> {
  await git(crew, repo, "fetch", "origin", `refs/heads/${branch.name}`);
  if ((await git(crew, repo, "rev-list", "--count", `${branch.sha}..${base}`)) !== "0") return false;
  const format = "--format=%H %(trailers:key=RangeProof-Job,valueonly,separator=%x2C)";
  const commits = (await git(crew, repo, "log", format, `${base}..${branch.sha}`)).split("\n").filter(Boolean);
  const prefix = `${jobId}-r`;
  return commits.length > 0 && commits.every((line) => {
    const trailer = line.slice(line.indexOf(" ") + 1).trim();
    return trailer.startsWith(prefix) && /^\d+$/.test(trailer.slice(prefix.length));
  });
}

/** Drops uncommitted edits, so a new Tirion run never starts from another run's half-made ones. */
export async function resetWorktree(crew: Checkouts, dir: string, commit = "HEAD"): Promise<void> {
  await git(crew, dir, "reset", "--hard", commit);
  await git(crew, dir, "clean", "-fd");
}

/** A symlink reads as its target, so a package cannot point us at a file of ours. */
function content(path: string): string | null {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  return stat.isSymbolicLink() ? readlinkSync(path) : readFileSync(path, "utf8");
}

/** Everything the worktree changes relative to base, committed or not. */
export async function changesSince(crew: Checkouts, dir: string, base: string): Promise<FileChange[]> {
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
