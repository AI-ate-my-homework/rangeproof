# rangeproof

A night crew that tests npm packages on a newer major of a peer dependency, and fixes what that breaks.

## The real run

On 23 December 2026 the crew ran for **6 h 15 min untouched** (09:00:14 to 15:15:14 UTC) with no restart, on ten real
ESLint plugins. The untouched [log](runs/night-1.log) and the [report it wrote](runs/night-1-report.md) are in this repository.

- **6 fixes merged** into our forks, each after SonarQube Cloud passed that exact commit. **2 were held back**: one fork
  had SonarQube's automatic analysis switched off, and in one Tirion asked for a permission it does not have at night.
- [`eslint-plugin-es`](https://github.com/AI-ate-my-homework/eslint-plugin-es/pull/1) went from 1,760 failing tests on
  ESLint 10 to 33. SonarQube refused the first fix (4.3% duplicated lines, limit 3%); Tirion's second one passed.
- **1,318 version checks**: 923 passed, 395 did not. Four plugins passed on every release tested. Merged does not
  mean finished: `es`, `cucumber`, `typescript-sort-keys` and `inclusive-language` still have failing tests.
- **The work took about 3 h 35 min.** Then the queue was empty, and the crew stood by, checking for new work every
  10 minutes. The log says so.

An earlier start the same day was stopped after a few minutes to fix a test-reporter bug, and is not part of this run.

## What it does

For each target package it runs the package's own tests on the baseline versions of one peer (say eslint 9)
and on a newer major (eslint 10). It groups the new failures into source-level causes, hands each cause to
Tirion, retests every version, opens a pull request on **our fork**, and merges only when SonarQube Cloud
passes that exact commit. In the time left it tests each package on every minor release of the peer. In the
morning it writes a report from what it stored.

## Architecture

| Omega agent | Does | LLM |
| --- | --- | --- |
| Scout | Newest peer release from the npm registry, base commit from the fork | none |
| Runner | Installs and tests in a bubblewrap sandbox, reruns failures once, classifies | none |
| Diagnostician | Reads one cause and returns `fix` or `skip`, a reason and a brief | `claude-sonnet-5-6` through the `claude` CLI |
| Fixer | Takes the brief and runs Tirion in a separate git worktree | Tirion, `claude-sonnet-5-6` |
| Gatekeeper | Verifies, commits, pushes, opens the pull request, waits for the gate, merges | none |
| Reporter | Writes the morning report from stored facts and the run log | none |

- **Threads.** A *probe* job (target, peer version, base commit) tests and classifies. Each cause becomes a *fix*
  job. Each job is one Omega workflow thread with separate steps: diagnose, fix, verify, commit, push, pull
  request, gate, merge, and a second round of all but the first. A *sweep* job has one thread per release.
- **Order.** Probes first, then fix jobs with the fewest places first, then sweep steps. The queue is checked
  again after every sweep step.
- **Handoff.** On `fix`, the Diagnostician hands off to the Fixer with Omega's handoff. The other agents' work
  runs as workflow tool steps; they are deterministic and call no model.
- **Facts.** `state/<run-id>/facts.db` holds jobs and step results. Every step checks it first, so a thread that
  Omega restarts from the beginning does nothing twice. Git, GitHub and Tirion steps also check the real world,
  for the case where the effect happened but was not recorded.
- **Earlier nights.** Before the Fixer is called, the fork is searched for the job's branch. If its commits all
  carry the job's `RangeProof-Job` trailer on top of the current base, that exact head is verified, gated and
  merged with no Tirion run, and the log and report say it was adopted from an earlier night. Otherwise new work
  goes to a new branch (`-r2`, `-r3`, …). Nothing is force-pushed.
- **One at a time.** Jobs run one after another. A merge moves the base, so queued jobs on the old base are
  marked superseded and the new base is probed again.
- **Code.** `src/night.ts` (the loop), `src/report.ts`, `src/crew/` (the agents and jobs), and the parts they use
  in `src/`: `sandbox.ts`, `classify.ts`, `verify.ts`, `tirion.ts`, `github.ts`, `sonar.ts`, `budget.ts`.

## One fix job per removed API

Failures are grouped as a maintainer would review them: one job, and one pull request, per removed API (or per
crash message) per target, listing every `file:line` with its failure count. The brief asks Tirion to fix every
place the same way, with one small helper inside the package when several files need it.

- The fix is accepted only if the whole group has **no** failure left on any version and no other test got worse.
- A test that now stops at the *next* error was already failing, so it is progress; after the merge it becomes a
  follow-up job.
- `Cannot read properties of undefined (reading 'esTreeNodeToTSNodeMap')` is the package reading
  `context.parserServices`. It is attributed to the source only when the stack shows the package's file.
- Tirion's limits grow with the number of files: 30 min and 60 model requests for one, plus 45 s and 4 requests
  per further file, up to 90 min and 400 requests.

## Range sweep

A peer range promises every release in it. When no probe or fix is queued, one sweep per target and base commit
tests the latest patch of every stable minor release from the baseline major to the registry's newest, newest
first.

- Each release is one durable step: a restart goes on with the next untested one.
- Each is recorded as pass, fail, tooling (only the test harness complains) or install failure, judged against
  the baseline of the same commit, with `versionPackages` applied. A release whose `engines.node` excludes our
  Node, or cannot be read, is not run and is recorded as not installed.
- One install folder per target; only the peer is swapped. `node_modules` is rebuilt when the other packages
  change.
- A release that fails while its neighbours pass is run once more. Still failing, it is a finding, and with a
  source cause it is probed by itself, which queues the fix job. Passing, it is reported as flaky.
- When no minor sweep is queued either, one lower-priority **patch sweep** per target and base tests every other
  stable release, newest first, by the same rules. Only a finished first pass gets one. While only patch sweeps
  are left, the Scout still looks every 10 minutes.
- The report gives the declared range, the proven range (longest unbroken run of passing releases over both
  passes), the gaps and the counts of each pass. A patch release not yet reached neither extends nor breaks that
  run, and is listed as untested. A new peer range is only ever suggested, for a human.
- **Until a fix is merged, the sweep runs on the base branch as it is**, without that fix. The report names the
  base commit. When the base moves, the sweep starts over on the new one.

## Setup

Needs Linux, Node 22.18+, `bwrap` (with user namespaces), `git`, `npm`, and logged-in `gh`, `claude` and `tirion`.

```sh
npm install
export RANGEPROOF_OWNER=your-github-account   # required; only its repositories are pushed to or merged in
export SONAR_TOKEN=...                        # optional for public projects
```

The variables are read from the environment; no `.env` file is loaded. Git needs a commit identity, and `gh`
must be able to authenticate `git` (`gh auth setup-git`).

`targets.json` lists the packages, one entry each:

```json
[{
  "name": "eslint-plugin-example",
  "upstreamRepo": "someone/eslint-plugin-example",
  "forkRepo": "your-github-account/eslint-plugin-example",
  "baseBranch": "main",
  "peerName": "eslint",
  "baselineVersions": ["9"],
  "newVersions": ["10"],
  "installArgs": ["--no-audit", "--no-fund"],
  "extraPackages": [],
  "testCommand": ["npx", "mocha", "--reporter", "json", "tests"],
  "reportFormat": "mocha-json",
  "timeoutMs": 600000,
  "sonarProjectKey": "your-github-account_eslint-plugin-example"
}]
```

`versionPackages` installs more packages for some peer majors only, replacing an `extraPackages` entry of the
same name: `{ "10": ["typescript@5.9"] }` is eslint 10 alone, `"9+"` is 9 and newer. The probe and the report
list what was pinned.

The base commit is read live from the fork. Without `baseBranch` the fork's default branch is read from it
too; it is never assumed to be `main`. With `"adapter": "rule-tester"`, `shim/` is copied into the tested
copy (never into a checkout that is committed) to convert old-format RuleTester data on ESLint 9+, and the
report says what was converted. `"reportFormat": "exit-code"` treats a plain test script as one test.

In the tested copy, mocha's `--reporter json` and jest's `--json` are replaced by the reporters in `shim/`,
which write only each test's id, status, message and stack. A run that does not finish leaves no report and
counts as a crash.

```sh
npm run probe -- --target eslint-plugin-header   # grid and causes only: no Tirion, no GitHub writes
```

The Scout queues work when the registry's newest
release is a newer major than the baseline; `newVersions` are tested alongside it. The fork needs a SonarQube
Cloud project that analyses its pull requests; without `sonarProjectKey` a fix is opened but never merged.

## How to run

```sh
npm run night -- --hours 6.25 --run-id 2026-12-23
npm run report -- --run-id 2026-12-23        # writes runs/2026-12-23-report.md
```

- The same `--run-id` resumes: unfinished jobs, the budget and the end time (set at first start) are kept.
- A lock allows one night per state directory.
- A heartbeat is printed every minute. Each step goes to `runs/<run-id>.log`.
- On an empty queue it checks npm and the fork bases every 10 minutes and logs that as idle.
  `--exit-when-idle` stops instead.
- After a rate limit or exit 75 it waits 60 s, doubling up to 30 min.
- Caps: `--max-runs 12`, `--max-usd 10`, `--reserve-usd 1` (charged while a run's cost is unknown). The night is
  the run id, so nothing resets at any clock time.

## The kill test

```sh
npm run plug-test
```

The first part kills a small demo job mid-step. The second kills the whole crew with SIGKILL **during a fix,
during a push, during the gate and in the middle of a sweep**, restarts it, and checks for one commit, one pull
request, one merge and each release swept once.
Two further nights check that a failing gate and a missing SonarQube project are never merged.

**It uses fakes:** `tirion`, `claude`, `gh`, SonarQube and the npm registry are stand-ins, and the GitHub remote
is a local bare repository. The night process, Omega, git, the sandbox, `npm install` and the signals are real.
It shows that restarts do not duplicate work. It does not show that the real services behave as the fakes do.

## Safety rules

- Unknown is never a pass. An unreadable report, a missing gate, a stale analysis or an unverifiable model
  parks the job or fails it.
- Merge needs a gate `OK` for the exact head commit, and the merge is pinned to that commit.
- Only repositories of `RANGEPROOF_OWNER` are cloned, pushed to or merged in. No force pushes.
- Package code runs only in the sandbox: network off for tests, `npm install --ignore-scripts`, only the
  system folders and Node visible (read-only), no home and no host `/tmp` (`TMPDIR` is private), and never
  inside a git checkout we run git in.
- The state and log folders and the targets file must be inside the project or your home folder.
  `RANGEPROOF_{GIT,GH,CLAUDE,TIRION}_BIN` accept only the program of that name in `/usr/bin`, `/usr/local/bin`,
  Node's folder, `~/nvm/current/bin` or `~/.local/bin`; test substitutes must be under `state/plug-test/`.
- Package text is untrusted. The Diagnostician has no tools; its reply must be the agreed JSON.
- A fix that touches tests, lockfiles, peer ranges or the adapter, or breaks a passing test, is rejected.
- A crash that stops a whole test file has no per-test report before the fix. Its fix is accepted when a
  report appears, the crash is gone, the baseline fully passes and the test count is at least the baseline's.
  What still fails after the merge is reported and queued as further fix jobs.
- A rejected fix or failed gate goes back to Tirion once, then the job waits for a human with its evidence.
- The Tirion worker cannot run commands (`--deny-tool shell`, `--shell-sandbox required`). A `permission_fail`
  is treated as our configuration problem: the job is parked, and no fix counts as rejected.
- Both models must be `claude-sonnet-5-6`; a reply served by anything else is refused.

## Honest limits

- **One real run is not proof of every case.** The run above used the real Tirion, `claude`, GitHub, npm and SonarQube
  Cloud. It had no crash, so its log shows no recovery. Killing and restarting a real crew was tested separately.
- Tirion's built-in Vortex checks are not available to participants, so the gate reads SonarQube Cloud directly.
- Tirion is confined by its own `workspace` access mode, not by our sandbox.
- Only failures recognised as removed or renamed APIs, with a stack frame in the package, are attributed to the
  source. Others are reported, not fixed.
- One rerun removes some flaky tests, not all. A sweep reruns only releases that fail alone.
- The first pass tests one patch per minor. Releases the patch sweep has not reached are untested, never claimed.
- A full sweep of ten targets is several hundred installs, the patch sweep many more; a night may end with
  releases untested.
- A Tirion run killed midway and relaunched counts once against the run cap, though the report counts both launches.
- A job already running when time is up is finished, so a night can end late.
- If `git` itself is killed (not just the night), a leftover `index.lock` will fail that job until removed.
- Cost figures are the tools' own estimates.

## Tools used

- **Tirion** (main tool, Sonnet 5.6).
- **Claude Code** (planning, review, prompts, running the crew's setup, parts of this README, and the demo film).
