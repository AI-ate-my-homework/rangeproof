// Fake executables for tests: each is a Node script that logs its arguments and then runs `body`.
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

export function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "rangeproof-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** `body` sees args (argv), state (persisted JSON), fs, and exit(code, stdout, stderr). */
export function fakeBin(dir: string, name: string, body: string, state: object = {}) {
  const path = join(dir, name);
  const stateFile = `${path}.state.json`;
  const log = `${path}.calls`;
  writeFileSync(stateFile, JSON.stringify(state));
  writeFileSync(
    path,
    `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
const state = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
function exit(code, stdout = "", stderr = "") {
  fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(state));
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  process.exit(code);
}
${body}
`,
  );
  chmodSync(path, 0o755);
  const calls = (): string[][] =>
    existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as string[]) : [];
  return { path, calls };
}
