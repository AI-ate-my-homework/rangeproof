import { createHash } from "node:crypto";
import { join } from "node:path";
import { createBudget } from "../budget.ts";
import { createGitHub } from "../github.ts";
import { logStep } from "../log.ts";
import { createSonarClient } from "../sonar.ts";
import { type Facts, openFacts } from "../store/facts.ts";
import type { Target } from "../targets.ts";

export interface CrewConfig {
  runId: string;
  /** Parent of every run's state folder. */
  stateDir: string;
  logDir: string;
  targets: Target[];
  /** The account that owns our forks. */
  owner: string;
  maxRuns: number;
  maxUsd: number;
  reserveUsdPerRun: number;
  tirionBin?: string;
  claudeBin?: string;
  ghBin?: string;
  gitBin?: string;
  sonarBaseUrl: string;
  registryUrl: string;
  tirionTimeoutSec: number;
  tirionMaxRequests: number;
}

export interface Crew {
  config: CrewConfig;
  runDir: string;
  facts: Facts;
  budget: ReturnType<typeof createBudget>;
  github: ReturnType<typeof createGitHub>;
  sonar: ReturnType<typeof createSonarClient>;
  /** One line in runs/<run-id>.log: time, agent, job, result. */
  log(agent: string, job: string, result: string): void;
}

export function openCrew(config: CrewConfig): Crew {
  const { runId, stateDir, logDir, owner, gitBin, ghBin, maxRuns, maxUsd, reserveUsdPerRun } = config;
  const log: Crew["log"] = (agent, job, result) => logStep(runId, agent, `${job} ${result}`, logDir);
  const runDir = join(stateDir, runId);
  const budget = createBudget({ file: join(runDir, "budget.db"), night: runId, maxRuns, maxUsd, reserveUsdPerRun });
  const github = createGitHub({ owner, gitBin, ghBin });
  const sonar = createSonarClient({ baseUrl: config.sonarBaseUrl });
  return { config, runDir, facts: openFacts(runDir), budget, github, sonar, log };
}

export const shortHash = (value: string): string => createHash("sha256").update(value).digest("hex").slice(0, 8);

export function targetOf({ config }: Crew, name: string): Target {
  const target = config.targets.find((entry) => entry.name === name);
  if (!target) throw new Error(`target ${name} is not in the targets file`);
  return target;
}
