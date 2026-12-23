import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, realpathSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import type { Readable } from "node:stream";
import { ALLOWED_INSTALL_ARGS, isPackageSpec, MAX_TIMEOUT_MS } from "./targets.ts";

export interface SandboxOptions {
  /** The only writable folder; the command starts in it. */
  targetDir: string;
  timeoutMs: number;
  /** Both must be outside targetDir, so sandboxed code cannot redirect them. */
  stdoutFile: string;
  stderrFile: string;
}

/** `exited` only when the command really started; setup failures are `sandbox-error`. */
export type SandboxResult =
  | { kind: "exited"; exitCode: number }
  | { kind: "timeout" }
  | { kind: "sandbox-error"; message: string };

/** Runs third-party code with the network off; `env` is added to the sandbox's clean environment. */
export function runTest(options: SandboxOptions & { command: string[]; env?: Record<string, string> }): Promise<SandboxResult> {
  return run(options, options.command, false, options.env);
}

/** The only networked run: `npm install`, always with --ignore-scripts. */
export async function runInstall(
  options: SandboxOptions & { installArgs: string[]; packages: string[] },
): Promise<SandboxResult> {
  const { installArgs, packages } = options;
  const bad = [
    ...installArgs.filter((arg) => !ALLOWED_INSTALL_ARGS.includes(arg)),
    ...packages.filter((spec) => !isPackageSpec(spec)),
  ];
  if (bad.length > 0) return { kind: "sandbox-error", message: `refused install arguments: ${bad.join(" ")}` };
  const noSave = packages.length > 0 ? ["--no-save"] : [];
  return run(options, ["npm", "install", ...installArgs, ...noSave, ...packages, "--ignore-scripts"], true);
}

const contains = (parent: string, child: string): boolean =>
  child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

function hiddenFolders(): string[] {
  const folders = [homedir(), userInfo().homedir, "/workspaces"].filter((folder) => existsSync(folder));
  return [...new Set(folders.map((folder) => realpathSync(folder)))];
}

/** Where a write to `path` would land, following symlinks. */
function realTarget(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  return join(realpathSync(dirname(resolve(path))), basename(path));
}

function checkedTargetDir(options: SandboxOptions): string {
  const target = realpathSync(options.targetDir);
  const exposed = hiddenFolders().find((folder) => contains(target, folder));
  if (exposed !== undefined) throw new Error(`targetDir ${target} would expose ${exposed}`);
  const outputs = [options.stdoutFile, options.stderrFile].map(realTarget);
  if (outputs.some((path) => contains(target, path))) throw new Error("output files must be outside targetDir");
  if (outputs[0] === outputs[1]) throw new Error("stdoutFile and stderrFile must differ");
  if (!(options.timeoutMs > 0 && options.timeoutMs <= MAX_TIMEOUT_MS)) throw new Error("invalid timeoutMs");
  return target;
}

/** /run holds host service sockets (docker, etc.); DNS config sometimes lives there too. */
function runFolderArgs(network: boolean): string[] {
  const args = ["--tmpfs", "/run"];
  if (!network || !existsSync("/etc/resolv.conf")) return args;
  const resolver = realpathSync("/etc/resolv.conf");
  return contains("/run", resolver) ? [...args, "--ro-bind", resolver, resolver] : args;
}

function bwrapArgs(target: string, command: string[], network: boolean, extra: Record<string, string>): string[] {
  const nodeRoot = dirname(dirname(realpathSync(process.execPath)));
  const hidden = hiddenFolders();
  if (hidden.some((folder) => contains(nodeRoot, folder))) throw new Error(`Node folder ${nodeRoot} would expose the home`);
  const env = { ...extra, PATH: `${join(nodeRoot, "bin")}:/usr/bin:/bin`, HOME: "/tmp/h", CI: "1" };
  return [
    ...["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--dir", "/tmp/h"],
    ...runFolderArgs(network),
    ...hidden.flatMap((folder) => ["--tmpfs", folder]),
    // Bound after the tmpfs mounts, which would otherwise hide them.
    ...["--ro-bind", nodeRoot, nodeRoot, "--bind", target, target, "--chdir", target],
    ...["--unshare-pid", network ? "--share-net" : "--unshare-net", "--die-with-parent", "--new-session"],
    "--clearenv",
    ...Object.entries(env).flatMap(([name, value]) => ["--setenv", name, value]),
    ...["--json-status-fd", "3", "--"],
    ...command,
  ];
}

/** bwrap reports "exit-code" only if the command was actually executed. */
function reportedExitCode(status: string): number | undefined {
  const match = /"exit-code":\s*(\d+)/.exec(status);
  return match ? Number(match[1]) : undefined;
}

function spawnSandbox(args: string[], options: SandboxOptions): Promise<SandboxResult> {
  const stdout = openSync(options.stdoutFile, "w");
  const stderr = openSync(options.stderrFile, "w");
  const child = spawn("bwrap", args, { detached: true, env: { PATH: "/usr/bin:/bin" }, stdio: ["ignore", stdout, stderr, "pipe"] });
  closeSync(stdout);
  closeSync(stderr);
  let status = "";
  (child.stdio[3] as Readable).on("data", (chunk) => (status += chunk));
  let timedOut = false;
  // Killing bwrap tears down its pid namespace, which takes every descendant with it.
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  }, options.timeoutMs);
  return new Promise((done) => {
    child.on("error", (error) => {
      clearTimeout(timer);
      done({ kind: "sandbox-error", message: error.message });
    });
    child.on("close", () => {
      clearTimeout(timer);
      if (timedOut) return done({ kind: "timeout" });
      const exitCode = reportedExitCode(status);
      if (exitCode !== undefined) return done({ kind: "exited", exitCode });
      done({ kind: "sandbox-error", message: readFileSync(options.stderrFile, "utf8").slice(0, 2000) });
    });
  });
}

async function run(
  options: SandboxOptions,
  command: string[],
  network: boolean,
  env: Record<string, string> = {},
): Promise<SandboxResult> {
  try {
    if (command.length === 0) throw new Error("empty command");
    return await spawnSandbox(bwrapArgs(checkedTargetDir(options), command, network, env), options);
  } catch (error) {
    return { kind: "sandbox-error", message: (error as Error).message };
  }
}
