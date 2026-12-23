// The command line and environment boundary: which folders and programs a caller may point us at.
import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT = fileURLToPath(new URL("..", import.meta.url));
/** The only place a substitute program outside the fixed install folders may come from. */
const TEST_TOOLS = join(PROJECT, "state", "plug-test");

export type Tool = "git" | "gh" | "claude" | "tirion";

/** Where `path` really leads; the part that does not exist yet is kept. A dangling link throws. */
function real(path: string): string {
  if (lstatSync(path, { throwIfNoEntry: false })) return realpathSync(path);
  return join(real(dirname(path)), basename(path));
}

/** The real path of `input`, which must lie inside one of the roots: the project or the home folder. */
export function allowedPath(input: string, roots: string[] = [PROJECT, homedir()]): string {
  const path = real(resolve(input));
  for (const root of roots) {
    if (path.startsWith(real(resolve(root)) + sep)) return path;
  }
  throw new Error(`refusing path ${JSON.stringify(input)}: it must be inside ${roots.join(" or ")}`);
}

const installFolders = (): string[] => [
  "/usr/bin",
  "/usr/local/bin",
  dirname(process.execPath),
  join(homedir(), "nvm", "current", "bin"),
  join(homedir(), ".local", "bin"),
];

/** An override from the environment: a listed install path, or a test's substitute under state/plug-test. */
export function allowedTool(tool: Tool, value: string | undefined): string | undefined {
  if (!value) return undefined;
  const listed = installFolders().map((folder) => join(folder, tool)).find((path) => path === value);
  return listed ?? allowedPath(value, [TEST_TOOLS]);
}
