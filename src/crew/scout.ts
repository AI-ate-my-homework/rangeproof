// Scout: one probe job per (target, newest peer version, fork base commit).
import { targetOf, type Crew } from "./context.ts";
import { forkHead } from "./repo.ts";
import { runOnce } from "./steps.ts";
import type { Target } from "../targets.ts";

export interface ProbeInput {
  version: string;
  base: string;
}

const major = (version: string): number => Number(/\d+/.exec(version)?.[0]);

/** The registry's newest release of the peer; throws rather than guess. */
async function newestRelease(registryUrl: string, name: string): Promise<string> {
  const response = await fetch(`${registryUrl}/${name.replace("/", "%2f")}`, {
    headers: { Accept: "application/vnd.npm.install-v1+json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`registry answered HTTP ${response.status} for ${name}`);
  const latest = ((await response.json()) as { "dist-tags"?: { latest?: unknown } })["dist-tags"]?.latest;
  if (typeof latest !== "string" || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(latest)) {
    throw new Error(`registry names no usable latest version of ${name}`);
  }
  return latest;
}

async function scoutTarget(crew: Crew, target: Target): Promise<void> {
  const latest = await newestRelease(crew.config.registryUrl, target.peerName);
  const base = await forkHead(crew, target);
  if (!(major(latest) > Math.max(...target.baselineVersions.map(major)))) {
    return crew.log("scout", target.name, `nothing newer than the baseline (latest ${target.peerName} is ${latest})`);
  }
  const id = `probe-${target.name}-${latest.replace(/[^A-Za-z0-9]/g, "_")}-${base.slice(0, 8)}`;
  const input: ProbeInput = { version: latest, base };
  if (crew.facts.add({ id, kind: "probe", target: target.name, input })) {
    crew.log("scout", id, `queued ${target.peerName} ${latest} on base ${base}`);
  }
}

/** A target that cannot be looked up is recorded as unknown and does not stop the others. */
export function scout(crew: Crew): Promise<void> {
  return runOnce("scout", () => scoutAll(crew));
}

async function scoutAll(crew: Crew): Promise<void> {
  for (const { name } of crew.config.targets) {
    try {
      await scoutTarget(crew, targetOf(crew, name));
      crew.facts.set("scout", name, { error: null });
    } catch (error) {
      const message = (error as Error).message;
      crew.facts.set("scout", name, { error: message });
      crew.log("scout", name, `unknown: ${message}`);
    }
  }
}
