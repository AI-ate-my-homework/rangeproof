import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { safeId } from "../src/log.ts";
import { allowedPath, allowedTool } from "../src/paths.ts";
import { tempDir } from "./fakes.ts";

test("only paths that really lie inside an allowed root are accepted", (t) => {
  const dir = tempDir(t);
  const root = join(dir, "root");
  mkdirSync(join(root, "in"), { recursive: true });
  symlinkSync(dir, join(root, "out"));
  symlinkSync(join(dir, "nowhere"), join(root, "dangling"));
  assert.ok(allowedPath(join(root, "in", "new", "file"), [root]).endsWith(join("root", "in", "new", "file")));
  for (const path of [root, dir, join(root, "..", "x"), join(root, "out", "x"), `${root}-sibling`]) {
    assert.throws(() => allowedPath(path, [root]), /refusing path/, path);
  }
  assert.throws(() => allowedPath(join(root, "dangling"), [root]));
});

test("a path written outside the roots is refused before the file system is asked about it", (t) => {
  const dir = tempDir(t);
  const root = join(dir, "root");
  const other = join(dir, "other");
  mkdirSync(root);
  mkdirSync(other);
  symlinkSync(join(dir, "nowhere"), join(dir, "dangling"));
  symlinkSync(other, join(root, "across"));
  symlinkSync(root, join(dir, "alias"));
  assert.throws(() => allowedPath(join(dir, "dangling"), [root]), /refusing path/);
  assert.ok(allowedPath(join(root, "across", "x"), [root, other]).endsWith(join("other", "x")));
  assert.ok(allowedPath(join(root, "x"), [join(dir, "alias")]).endsWith(join("root", "x")));
});

test("by default the project and the home folder are the roots", () => {
  assert.equal(allowedPath("state"), resolve("state"));
  assert.ok(allowedPath(join(homedir(), "reh", "state")));
  assert.throws(() => allowedPath("/etc/passwd"), /refusing path/);
});

test("an executable override is a listed install path or a substitute under state/plug-test", () => {
  assert.equal(allowedTool("git", undefined), undefined);
  assert.equal(allowedTool("git", ""), undefined);
  assert.equal(allowedTool("git", "/usr/bin/git"), "/usr/bin/git");
  assert.equal(allowedTool("git", resolve("state/plug-test/x/git")), resolve("state/plug-test/x/git"));
  for (const path of ["git", "/usr/bin/env", "/tmp/git", resolve("state/git"), join(homedir(), "git")]) {
    assert.throws(() => allowedTool("git", path), /refusing path/, path);
  }
});

test("a run id from the command line is checked strictly", () => {
  assert.equal(safeId("2026-12-23_a"), "2026-12-23_a");
  for (const id of ["", "../x", "a/b", "a\n", "a b"]) assert.throws(() => safeId(id), /unsafe id/);
});
