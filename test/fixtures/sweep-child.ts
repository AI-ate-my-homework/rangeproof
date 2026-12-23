// Runs one sweep to its end with a stand-in runner, so a test can SIGKILL it mid-release. The first
// time it reaches HANG_AT it leaves a marker and never returns.
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openCrew } from "../../src/crew/context.ts";
import { runSweep, type SweepInput, type SweepRunner } from "../../src/crew/sweep.ts";
import type { Target } from "../../src/targets.ts";

const [dir = "", gitBin = "", hangAt = ""] = process.argv.slice(2);
const marker = join(dir, "hung");

const runner: SweepRunner = {
  source: async () => dir,
  async test(_target: Target, _source, _folder, version) {
    if (version === hangAt && !existsSync(marker)) {
      writeFileSync(marker, "");
      await new Promise(() => setInterval(() => {}, 1000));
    }
    appendFileSync(join(dir, "tested"), `${version}\n`);
    const passed = version !== "9.1.0";
    const message = passed ? "" : "boom";
    return { version, result: { kind: "report", results: [{ testId: "t", passed, message, stack: "" }] } };
  },
};

const target = {
  name: "pkg", forkRepo: "me/pkg", upstreamRepo: "them/pkg", baseBranch: "main", peerName: "eslint",
  baselineVersions: ["8"], newVersions: ["9"],
} as Target;

const crew = openCrew({
  runId: "sweep-test", stateDir: join(dir, "state"), logDir: join(dir, "runs"), targets: [target], owner: "me", gitBin,
  maxRuns: 1, maxUsd: 1, reserveUsdPerRun: 1, sonarBaseUrl: "http://127.0.0.1:9", registryUrl: "http://127.0.0.1:9",
  tirionTimeoutSec: 1, tirionMaxRequests: 1,
});
for (let job = crew.facts.next(); job?.kind === "sweep"; job = crew.facts.next()) {
  await runSweep(crew, job as Parameters<typeof runSweep>[1] & { input: SweepInput }, runner);
}
crew.facts.close();
