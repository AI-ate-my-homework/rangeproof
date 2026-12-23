import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { runInstall, runTest } from "../src/sandbox.ts";

// These run real bubblewrap; they fail (never skip) where it cannot create namespaces.

function setup(t: TestContext) {
  // Inside the home folder on purpose: the target must be bound back over the tmpfs.
  const home = mkdtempSync(join(homedir(), ".rangeproof-test-"));
  const out = mkdtempSync(join(tmpdir(), "rangeproof-out-"));
  t.after(() => {
    for (const dir of [home, out]) rmSync(dir, { recursive: true, force: true });
  });
  const targetDir = join(home, "target");
  mkdirSync(targetDir);
  const options = { targetDir, timeoutMs: 30_000, stdoutFile: join(out, "stdout"), stderrFile: join(out, "stderr") };
  const script = (code: string) => runTest({ ...options, command: ["node", "-e", code] });
  const stdout = () => readFileSync(options.stdoutFile, "utf8");
  return { home, targetDir, out, options, script, stdout };
}

test("a sandboxed process cannot read a file in the home folder", async (t) => {
  const { home, targetDir, script, stdout } = setup(t);
  const secret = join(home, "secret.txt");
  writeFileSync(secret, "top-secret");
  symlinkSync(secret, join(targetDir, "link"));
  const result = await script(`
    const fs = require("fs");
    for (const path of [${JSON.stringify(secret)}, "link"]) {
      try { console.log("READ " + fs.readFileSync(path, "utf8")); } catch (e) { console.log(e.code); }
    }
    fs.writeFileSync("written", "ok");
  `);
  assert.deepEqual(result, { kind: "exited", exitCode: 0 });
  assert.equal(stdout(), "ENOENT\nENOENT\n");
  assert.equal(readFileSync(join(targetDir, "written"), "utf8"), "ok");
});

test("the environment is cleared, the network is off and only the target is writable", async (t) => {
  const { script, stdout } = setup(t);
  process.env.RANGEPROOF_SECRET = "leak";
  t.after(() => delete process.env.RANGEPROOF_SECRET);
  const result = await script(`
    const os = require("os"), fs = require("fs");
    console.log(Object.keys(process.env).filter((k) => k !== "PWD").sort().join());
    console.log(Object.keys(os.networkInterfaces()).filter((n) => n !== "lo").length);
    try { fs.writeFileSync("/etc/rangeproof", "x"); } catch (e) { console.log(e.code); }
    process.exit(3);
  `);
  assert.deepEqual(result, { kind: "exited", exitCode: 3 });
  assert.equal(stdout(), "CI,HOME,PATH,TMPDIR\n0\nEROFS\n");
});

test("a timeout kills the whole process tree", async (t) => {
  const { targetDir, options } = setup(t);
  const late = "setTimeout(() => require('fs').writeFileSync('late', 'x'), 2500)";
  const parent = `
    require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(late)}], { detached: true, stdio: "ignore" }).unref();
    require("fs").writeFileSync("started", "x");
    setInterval(() => {}, 1000);
  `;
  const result = await runTest({ ...options, timeoutMs: 1000, command: ["node", "-e", parent] });
  assert.deepEqual(result, { kind: "timeout" });
  assert.ok(existsSync(join(targetDir, "started")));
  await sleep(2500);
  assert.ok(!existsSync(join(targetDir, "late")));
});

test("a command that never starts is a sandbox error, not an exit code", async (t) => {
  const { options } = setup(t);
  const result = await runTest({ ...options, command: ["/does-not-exist"] });
  assert.equal(result.kind, "sandbox-error");
});

test("unsafe folders, output files and install arguments are refused", async (t) => {
  const { targetDir, options } = setup(t);
  const refused = async (run: ReturnType<typeof runTest>, message: RegExp) => {
    const result = await run;
    assert.ok(result.kind === "sandbox-error" && message.test(result.message), JSON.stringify(result));
  };
  await refused(runTest({ ...options, targetDir: homedir(), command: ["true"] }), /would expose/);
  await refused(runTest({ ...options, targetDir: "/", command: ["true"] }), /would expose/);
  await refused(runTest({ ...options, stdoutFile: join(targetDir, "o"), command: ["true"] }), /outside targetDir/);
  const install = { ...options, installArgs: [], packages: [] };
  await refused(runInstall({ ...install, installArgs: ["--"] }), /refused install/);
  await refused(runInstall({ ...install, packages: ["--ignore-scripts=false"] }), /refused install/);
});

test("install never runs lifecycle scripts", async (t) => {
  const { targetDir, options } = setup(t);
  const manifest = { name: "p", version: "1.0.0", scripts: { postinstall: "touch ran-script" } };
  writeFileSync(join(targetDir, "package.json"), JSON.stringify(manifest));
  const result = await runInstall({ ...options, installArgs: ["--no-audit", "--no-fund"], packages: [] });
  assert.deepEqual(result, { kind: "exited", exitCode: 0 });
  assert.ok(!existsSync(join(targetDir, "ran-script")));
});
