// Crew kill test. FAKES: tirion, claude, gh, SonarQube and the npm registry are stand-ins, and "github.com" is a
// local bare repository. Real: the night process, git, Omega, the sandbox, npm install and SIGKILL.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { processStartTime } from "../src/child.ts";
import { openFacts } from "../src/store/facts.ts";

type Check = (name: string, ok: boolean, detail?: string) => void;

// Only a limit on waiting for an observed state, so it is far above what a loaded machine needs.
const LIMIT_MS = 10 * 60_000;

const root = fileURLToPath(new URL("..", import.meta.url));
/** The night accepts state, targets and substitute tools only from inside the project. */
const PLUG_DIR = resolve(root, "state", "plug-test");
/** Fixed programs, never looked up on PATH. */
const GIT = ["/usr/bin/git", "/usr/local/bin/git", "/bin/git"].find((path) => existsSync(path)) ?? "/usr/bin/git";
const NPM = join(dirname(process.execPath), "npm");
const FORK_URL = "https://github.com/me/rp-fixture.git";
const FIXED = `const peer = require("rp-peer");\nexports.greet = (name) => (peer.greet || peer.hello)(name);\n`;
const ORIGINAL = `const peer = require("rp-peer");\nexports.greet = (name) => peer.hello(name);\n`;

function files(dir: string, entries: Record<string, string>): void {
  for (const [name, content] of Object.entries(entries)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
}

const gitEnv = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "plug",
  GIT_AUTHOR_EMAIL: "plug@example.invalid",
  GIT_COMMITTER_NAME: "plug",
  GIT_COMMITTER_EMAIL: "plug@example.invalid",
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync(GIT, args, { cwd, encoding: "utf8", env: { ...process.env, ...gitEnv } }).trim();

/** A Node script as an executable. `hang()` leaves its pid in a marker and never returns. */
function fake(dir: string, name: string, body: string): string {
  const path = join(dir, name);
  const prelude = `#!${process.execPath}
const fs = require("node:fs");
const cp = require("node:child_process");
const args = process.argv.slice(2);
const dir = ${JSON.stringify(dir)};
// Renamed into place: the test must never see the marker before the pid is in it.
const hang = (name) => { const marker = dir + "/" + name + ".hung";
  fs.writeFileSync(marker + ".tmp", String(process.pid)); fs.renameSync(marker + ".tmp", marker); setInterval(() => {}, 1000); };
const once = (name) => !fs.existsSync(dir + "/" + name + ".hung");
const note = (name, line) => fs.appendFileSync(dir + "/" + name, line + "\\n");
`;
  writeFileSync(path, prelude + body);
  chmodSync(path, 0o755);
  return path;
}

function fakeTools(dir: string) {
  const bare = join(dir, "remote.git");
  const gitFake = fake(dir, "git", `
if (args.includes("get-url")) { console.log(${JSON.stringify(FORK_URL)}); process.exit(0); }
const real = args.map((arg) => (arg === ${JSON.stringify(FORK_URL)} ? ${JSON.stringify(bare)} : arg));
const result = cp.spawnSync(${JSON.stringify(GIT)}, real, { stdio: "inherit" });
if (args.includes("push") && result.status === 0 && once("push")) hang("push"); // pushed, but never reported
else process.exit(result.status ?? 1);
`);
  const tirion = fake(dir, "tirion", `
const cwd = args[args.indexOf("--cd") + 1];
note("tirion.launches", fs.readFileSync(cwd + "/lib/index.js", "utf8").includes("half") ? "dirty" : "clean");
const again = args[args.indexOf("--prompt") + 1].includes("previous attempt was rejected");
if (again) note("tirion.sent-back", args[args.indexOf("--prompt") + 1].includes("SonarQube") ? "sonar" : "other");
// The night records this process just after starting it. Killed before that, a restart could not find it.
const recorded = () => { try {
  return JSON.parse(fs.readFileSync(args[args.indexOf("--result-file") + 1] + ".child.json", "utf8")).pid === process.pid;
} catch { return false; } };
if (once("fix")) {
  fs.writeFileSync(cwd + "/lib/index.js", "half an edit");
  const deadline = Date.now() + ${LIMIT_MS};
  const poll = () => {
    if (recorded()) hang("fix");
    else if (Date.now() < deadline) setTimeout(poll, 25);
    else process.exit(1);
  };
  poll();
}
else {
  fs.writeFileSync(cwd + "/lib/index.js", ${JSON.stringify(FIXED)} + (again ? "// second attempt\\n" : ""));
  const usage = { input_tokens: 1, output_tokens: 1, estimated_usd_micros: 10000,
    provider_requests: [{ served_model: "claude-sonnet-5-6", response_accepted: true }] };
  fs.writeFileSync(args[args.indexOf("--result-file") + 1], JSON.stringify({ exit_code: 0, final_text: "fixed", usage: { session: usage } }));
}
`);
  const claude = fake(dir, "claude", `
fs.readFileSync(0);
const result = JSON.stringify({ decision: "fix", reason: "hello was renamed", brief: "call greet when it exists" });
console.log(JSON.stringify({ type: "result", is_error: false, result, total_cost_usd: 0, modelUsage: { "claude-sonnet-5-6": {} } }));
`);
  const gh = fake(dir, "gh", `
const file = dir + "/gh.json";
const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : { prs: [], merges: 0 };
const git = (...a) => cp.execFileSync(${JSON.stringify(GIT)}, a, { cwd: ${JSON.stringify(bare)}, encoding: "utf8" }).trim();
const flag = (name) => args[args.indexOf(name) + 1];
const view = (pr) => ({ ...pr, headRefOid: git("rev-parse", "refs/heads/" + pr.headRefName) });
const numbered = (n) => state.prs.find((pr) => pr.number === Number(n));
if (args[0] === "api") numbered(args[3].split("/").at(-1)).body = args.at(-1).slice("body=".length);
if (args[1] === "list") console.log(JSON.stringify(state.prs.map(view)));
if (args[1] === "view") console.log(JSON.stringify(view(numbered(args[2]))));
if (args[1] === "create") state.prs.push({ number: state.prs.length + 1, url: "https://github.invalid/pull/" + (state.prs.length + 1),
  state: "OPEN", body: flag("--body"), headRefName: flag("--head"), baseRefName: flag("--base"), isCrossRepository: false });
if (args[1] === "merge") {
  const pr = numbered(args[2]);
  const head = view(pr).headRefOid;
  if (pr.state !== "OPEN" || flag("--match-head-commit") !== head) process.exit(1);
  const base = "refs/heads/" + pr.baseRefName;
  git("update-ref", base, git("commit-tree", head + "^{tree}", "-p", git("rev-parse", base), "-p", head, "-m", "merge"));
  pr.state = "MERGED";
  state.merges++;
}
fs.writeFileSync(file, JSON.stringify(state));
`);
  return { bare, gitFake, tirion, claude, gh };
}

function fixture(dir: string, bare: string, registry: string): void {
  const seed = join(dir, "seed");
  files(seed, {
    "package.json": JSON.stringify({ name: "rp-fixture", version: "1.0.0", peerDependencies: { "rp-peer": ">=1" } }),
    ".npmrc": `registry=${registry}/\n`,
    ".gitignore": "node_modules/\n",
    "lib/index.js": ORIGINAL,
    "test/run.js": `
const { greet } = require("../lib/index.js");
const file = "test/run.js";
const passes = [];
const failures = [];
for (const name of ["ann", "bob"]) {
  const test = { fullTitle: "greets " + name, file, err: {} };
  try {
    if (greet(name) !== "hi " + name) throw new Error("wrong greeting");
    passes.push(test);
  } catch (error) {
    failures.push({ ...test, err: { message: error.message, stack: error.stack } });
  }
}
console.log(JSON.stringify({ stats: { passes: passes.length, failures: failures.length }, passes, failures }));
process.exitCode = failures.length;
`,
  });
  git(seed, "init", "-q", "-b", "main");
  git(seed, "add", "--all");
  git(seed, "commit", "-q", "-m", "fixture");
  git(dir, "clone", "-q", "--bare", seed, bare);
}

/** Packs rp-peer 1.0.0 and 1.1.0 (have hello) and 2.0.0 (renamed it to greet). 1.1.0 is only swept. */
function packPeers(dir: string): Map<string, Buffer> {
  return new Map(
    [["1.0.0", "hello"], ["1.1.0", "hello"], ["2.0.0", "greet"]].map(([version, name]) => {
      const source = join(dir, `peer-${version}`);
      files(source, {
        "package.json": JSON.stringify({ name: "rp-peer", version }),
        "index.js": `exports.${name} = (who) => "hi " + who;\n`,
      });
      execFileSync(NPM, ["pack", "--silent", "--pack-destination", dir], { cwd: source, stdio: "ignore" });
      return [version!, readFileSync(join(dir, `rp-peer-${version}.tgz`))];
    }),
  );
}

async function listen(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The first request for 1.1.0 is never answered and leaves `sweep.hung`: the "sweep" kill. */
function registryServer(dir: string, tarballs: Map<string, Buffer>): Server {
  const marker = join(dir, "sweep.hung");
  return createServer((request, response) => {
    const tarball = /rp-peer-([\d.]+)\.tgz$/.exec(request.url!);
    if (tarball?.[1] === "1.1.0" && !existsSync(marker)) return void writeFileSync(marker, "");
    if (tarball) return void response.end(tarballs.get(tarball[1]!));
    if (request.url !== "/rp-peer") return void response.writeHead(404).end("{}");
    const host = `http://${request.headers.host}`;
    const versions = Object.fromEntries(
      [...tarballs].map(([version, data]) => {
        const integrity = `sha512-${createHash("sha512").update(data).digest("base64")}`;
        const dist = { tarball: `${host}/rp-peer-${version}.tgz`, integrity };
        return [version, { name: "rp-peer", version, dist }];
      }),
    );
    response.end(JSON.stringify({ name: "rp-peer", "dist-tags": { latest: "2.0.0" }, versions }));
  });
}

/** Answers nothing until `gate.released` exists (the "gate" kill); then reports `status` for the pushed head. */
function sonarServer(dir: string, bare: string, status: "OK" | "ERROR"): Server {
  return createServer((request, response) => {
    // Retries of a timed-out request hang too, so the night cannot pass the gate before the test kills it.
    if (!existsSync(join(dir, "gate.released"))) return void writeFileSync(join(dir, "gate.hung"), "");
    const { prs } = JSON.parse(readFileSync(join(dir, "gh.json"), "utf8")) as { prs: { number: number; headRefName: string }[] };
    const analysed = prs.map((pr) => ({ key: String(pr.number), commit: { sha: git(bare, "rev-parse", pr.headRefName) } }));
    const url = request.url!;
    let body: object = { pullRequests: analysed };
    if (url.startsWith("/api/qualitygates/")) body = { projectStatus: { status, conditions: [] } };
    if (url.startsWith("/api/issues/")) body = { paging: { total: 1 }, issues: [{ key: "i", message: "planted issue" }] };
    response.end(JSON.stringify(body));
  });
}

async function waitFor(path: string, child: ChildProcess, output: () => string): Promise<void> {
  const deadline = Date.now() + LIMIT_MS;
  while (Date.now() < deadline) {
    if (existsSync(path)) return;
    if (child.exitCode !== null || child.signalCode !== null) break;
    await sleep(50);
  }
  throw new Error(`never reached ${path}:\n${output().slice(-3000)}`);
}

function starter(dir: string, args: string[], env: NodeJS.ProcessEnv) {
  return () => {
    const limit = { timeout: LIMIT_MS, killSignal: "SIGKILL" as const };
    const child = spawn(process.execPath, [join(root, "src", "night.ts"), ...args], { cwd: root, env, ...limit });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    const closed = once(child, "close") as Promise<[number | null, NodeJS.Signals | null]>;
    return { child, closed, output: () => output };
  };
}

const lines = (path: string) => (existsSync(path) ? readFileSync(path, "utf8").trim().split("\n") : []);
const hungPid = (dir: string, name: string) => Number(readFileSync(join(dir, `${name}.hung`), "utf8"));

function outcome(dir: string, bare: string, state: string) {
  const gh = JSON.parse(readFileSync(join(dir, "gh.json"), "utf8")) as { prs: unknown[]; merges: number };
  const facts = openFacts(join(state, "crew-plug"));
  const fixes = facts.jobs().filter((job) => job.kind === "fix");
  facts.close();
  return {
    commits: git(bare, "log", "--format=%H", "--grep=^RangeProof-Job: ", "--all").split("\n").filter(Boolean).length,
    pulls: gh.prs.length,
    merges: gh.merges,
    launches: lines(join(dir, "tirion.launches")),
    fixes: fixes.map((job) => job.status),
  };
}

interface Scenario {
  /** Hang once at fix, push, gate and mid-sweep so the test can kill the night there. */
  kills: boolean;
  gate: "OK" | "ERROR";
  sonarProject: boolean;
}

async function withCrew(check: Check, scenario: Scenario, body: (crew: Awaited<ReturnType<typeof setup>>) => Promise<void>): Promise<void> {
  mkdirSync(PLUG_DIR, { recursive: true });
  const dir = mkdtempSync(join(PLUG_DIR, "work-"));
  // The fakes are CommonJS scripts without an extension, inside a project that is ESM.
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "commonjs" }));
  const servers: Server[] = [];
  const running: ChildProcess[] = [];
  try {
    await body(await setup(dir, scenario, servers, running));
  } catch (error) {
    check("crew: scenario ran to completion", false, String(error));
  } finally {
    for (const child of running) child.kill("SIGKILL");
    stopHung(dir);
    for (const server of servers) {
      server.closeAllConnections();
      server.close();
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A killed night could not stop its hung tools, so the test does. */
function stopHung(dir: string): void {
  for (const name of ["fix", "push"]) {
    if (!existsSync(join(dir, `${name}.hung`)) || !(hungPid(dir, name) > 1)) continue;
    try {
      process.kill(hungPid(dir, name), "SIGKILL");
    } catch {
      // already gone
    }
  }
}

async function setup(dir: string, scenario: Scenario, servers: Server[], running: ChildProcess[]) {
  const logDir = join(PLUG_DIR, `crew-${Date.now()}-${process.pid}`, "runs");
  const state = join(dir, "state");
  const { bare, gitFake, tirion, claude, gh } = fakeTools(dir);
  if (!scenario.kills) for (const marker of ["fix.hung", "push.hung", "gate.released", "sweep.hung"]) writeFileSync(join(dir, marker), "0");
  const registry = registryServer(dir, packPeers(dir));
  const sonar = sonarServer(dir, bare, scenario.gate);
  servers.push(registry, sonar);
  const registryUrl = await listen(registry);
  fixture(dir, bare, registryUrl);
  const target = {
    name: "fixture", upstreamRepo: "someone/rp-fixture", forkRepo: "me/rp-fixture", baseBranch: "main",
    commit: git(bare, "rev-parse", "main"), peerName: "rp-peer", baselineVersions: ["1.0.0"], newVersions: ["2.0.0"],
    installArgs: ["--no-audit", "--no-fund", "--no-package-lock"], extraPackages: [], testCommand: ["node", "test/run.js"],
    reportFormat: "mocha-json", timeoutMs: LIMIT_MS, ...(scenario.sonarProject ? { sonarProjectKey: "me_rp-fixture" } : {}),
  };
  writeFileSync(join(dir, "targets.json"), JSON.stringify([target]));
  const env = {
    ...process.env, ...gitEnv, RANGEPROOF_OWNER: "me", RANGEPROOF_TIRION_BIN: tirion, RANGEPROOF_CLAUDE_BIN: claude,
    RANGEPROOF_GH_BIN: gh, RANGEPROOF_GIT_BIN: gitFake, RANGEPROOF_SONAR_URL: await listen(sonar),
    RANGEPROOF_REGISTRY_URL: registryUrl, SONAR_TOKEN: "",
  };
  const paths = ["--state-dir", state, "--log-dir", logDir, "--targets", join(dir, "targets.json")];
  // All restarts share one deadline, so it must outlast every one of them on a slow machine.
  const start = (runId = "crew-plug") => {
    const night = starter(dir, ["--run-id", runId, "--hours", "2", "--exit-when-idle", ...paths], env)();
    running.push(night.child);
    return night;
  };
  const report = (runId = "crew-plug") => {
    const args = [join(root, "src", "report.ts"), "--run-id", runId, ...paths];
    execFileSync(process.execPath, args, { cwd: root, env, stdio: "pipe" });
    return readFileSync(join(logDir, `${runId}-report.md`), "utf8");
  };
  const log = (runId = "crew-plug") => lines(join(logDir, `${runId}.log`));
  /** A later night may find the fork's SonarQube project configured. */
  const addSonarProject = () =>
    writeFileSync(join(dir, "targets.json"), JSON.stringify([{ ...target, sonarProjectKey: "me_rp-fixture" }]));
  return { dir, bare, state, logDir, start, report, log, addSonarProject };
}

async function finish(check: Check, { start }: Awaited<ReturnType<typeof setup>>, name: string, runId?: string): Promise<void> {
  const night = start(runId);
  const [code] = await night.closed;
  check(name, code === 0, code === 0 ? "" : night.output().slice(-3000));
}

async function killTest(check: Check, crew: Awaited<ReturnType<typeof setup>>): Promise<void> {
    const { dir, bare, state, logDir, start } = crew;
    for (const step of ["fix", "push", "gate", "sweep"]) {
      const night = start();
      await waitFor(join(dir, `${step}.hung`), night.child, night.output);
      night.child.kill("SIGKILL");
      const [, signal] = await night.closed;
      check(`crew: night SIGKILLed during ${step}`, signal === "SIGKILL");
      if (step === "gate") writeFileSync(join(dir, "gate.released"), "");
    }
    await finish(check, crew, "crew: the restarted night finishes");

    const got = outcome(dir, bare, state);
    check("crew: exactly one commit", got.commits === 1, `${got.commits}`);
    check("crew: exactly one pull request", got.pulls === 1, `${got.pulls}`);
    check("crew: exactly one merge", got.merges === 1, `${got.merges}`);
    check("crew: the one fix job is merged", got.fixes.join() === "merged", got.fixes.join());
    check("crew: the fix is on the fork's main", git(bare, "show", "main:lib/index.js") === FIXED.trim());
    check(
      "crew: Tirion ran twice (once killed), each time from a clean tree",
      got.launches.join() === "clean,clean",
      got.launches.join(),
    );
    check("crew: the killed Tirion run was stopped", processStartTime(hungPid(dir, "fix")) === undefined);

    await finish(check, crew, "crew: one more start exits cleanly");
    check("crew: one more start does no new work", JSON.stringify(outcome(dir, bare, state)) === JSON.stringify(got));

    const swept = crew.log().flatMap((line) => / sweep-\S+ (v\d+_\d+_\d+): (?!already done)/.exec(line)?.[1] ?? []);
    check("crew: the killed sweep tested each release exactly once", swept.join() === "v2_0_0,v1_1_0,v1_0_0", swept.join());

    const report = crew.report();
    check(
      "crew: the report states the merge, the kills and that fakes were used",
      /1 fix\(es\) merged/.test(report) && report.split("killed without a stop line").length === 5 && report.includes("substitute tools"),
    );
    check("crew: the report states the swept range", report.includes("Proven range: 1.0.0 to 2.0.0"));
    console.log(`log and report: ${logDir}`);
}

async function refusedGate(check: Check, crew: Awaited<ReturnType<typeof setup>>): Promise<void> {
  await finish(check, crew, "crew: a night with a failing gate finishes");
  const got = outcome(crew.dir, crew.bare, crew.state);
  check("crew: a failing gate is never merged", got.merges === 0 && got.pulls === 1, `${got.merges} merges`);
  check("crew: parked after exactly two rounds", got.fixes.join() === "parked" && got.commits === 2 && got.launches.length === 2);
  check("crew: the gate's reasons went back to Tirion once", lines(join(crew.dir, "tirion.sent-back")).join() === "sonar");
  const [pull] = (JSON.parse(readFileSync(join(crew.dir, "gh.json"), "utf8")) as { prs: { body: string }[] }).prs;
  check(
    "crew: the pull request body names the run, the author and the versions",
    ["run id `crew-plug`", "written by Tirion with claude-sonnet-5-6", "| rp-peer 2.0.0 |"].every((part) => pull!.body.includes(part)),
  );
  check("crew: the report says it was rejected twice", crew.report().includes("rejected twice"));
}

async function noProject(check: Check, crew: Awaited<ReturnType<typeof setup>>): Promise<void> {
  await finish(check, crew, "crew: a night without a SonarQube project finishes");
  const got = outcome(crew.dir, crew.bare, crew.state);
  check("crew: without a SonarQube project nothing is merged", got.merges === 0 && got.fixes.join() === "parked");
  check("crew: it is parked as gate not proven", crew.report().includes("gate not proven"));
}

/** The first night has no SonarQube project, so it leaves its pull request open for the second. */
async function adoption(check: Check, crew: Awaited<ReturnType<typeof setup>>, broken: boolean): Promise<void> {
  const { dir, bare } = crew;
  await finish(check, crew, "crew: the earlier night finishes", "night-1");
  const branch = git(bare, "for-each-ref", "--format=%(refname:short)", "refs/heads/rangeproof");
  if (broken) {
    // Someone's later commit under the job's trailer undoes the fix, so verification must fail.
    const clone = join(dir, "tamper");
    git(dir, "clone", "-q", "--branch", branch, bare, clone);
    writeFileSync(join(clone, "lib/index.js"), ORIGINAL);
    const jobId = branch.slice("rangeproof/".length);
    git(clone, "commit", "-q", "-a", "-m", "undo", "-m", `RangeProof-Job: ${jobId}-r2`);
    git(clone, "push", "-q", "origin", branch);
  }
  const earlier = git(bare, "rev-parse", branch);
  crew.addSonarProject();
  await finish(check, crew, "crew: the later night finishes", "night-2");

  const gh = JSON.parse(readFileSync(join(dir, "gh.json"), "utf8")) as { prs: { headRefName: string }[]; merges: number };
  const launches = lines(join(dir, "tirion.launches")).length;
  const log = crew.log("night-2").join("\n");
  const report = crew.report("night-2");
  check("crew: the later night merges once", gh.merges === 1, `${gh.merges}`);
  check("crew: the earlier branch is never rewritten", git(bare, "rev-parse", branch) === earlier);
  if (broken) {
    const heads = gh.prs.map((pr) => pr.headRefName).join();
    check("crew: work that fails verification gets one new Tirion run", launches === 2, `${launches}`);
    check("crew: the new work goes to a new branch", heads === `${branch},${branch}-r2`, heads);
    check("crew: the report says the earlier work was not used", report.includes("was rejected and not used"));
    return;
  }
  check("crew: adopting needs no new Tirion run and no new pull request", launches === 1 && gh.prs.length === 1, `${launches}`);
  check("crew: the adoption is logged", log.includes("adopted from an earlier night"));
  check("crew: the report states the adoption", report.includes("1 adopted from an earlier night, not fixed in this run"));
}

export async function crewPlugTest(check: Check): Promise<void> {
  console.log("\n--- crew kill test (FAKE tirion, claude, gh, SonarQube, npm registry; local bare git remote) ---");
  await withCrew(check, { kills: true, gate: "OK", sonarProject: true }, (crew) => killTest(check, crew));
  console.log("\n--- crew gate refusals (same FAKES) ---");
  await withCrew(check, { kills: false, gate: "ERROR", sonarProject: true }, (crew) => refusedGate(check, crew));
  await withCrew(check, { kills: false, gate: "OK", sonarProject: false }, (crew) => noProject(check, crew));
  console.log("\n--- crew adopting an earlier night's pull request (same FAKES) ---");
  for (const broken of [false, true]) {
    await withCrew(check, { kills: false, gate: "OK", sonarProject: false }, (crew) => adoption(check, crew, broken));
  }
}
