// Scout: one probe job per (target, newest peer version, fork base commit).
import { targetOf, type Crew } from "./context.ts";
import { forkHead } from "./repo.ts";
import { runOnce } from "./steps.ts";
import type { Target } from "../targets.ts";

export interface ProbeInput {
  version: string;
  base: string;
  /** Test exactly this release, even if a bare major already covers it (a sweep finding). */
  exact?: boolean;
}

const major = (version: string): number => Number(/\d+/.exec(version)?.[0]);

export interface Release {
  version: string;
  /** The release's `engines.node`, if it names one. */
  node?: string;
}

interface Packument {
  "dist-tags"?: { latest?: unknown };
  versions?: Record<string, { engines?: { node?: unknown } }>;
}

async function packument(registryUrl: string, name: string): Promise<Packument> {
  const response = await fetch(`${registryUrl}/${name.replace("/", "%2f")}`, {
    headers: { Accept: "application/vnd.npm.install-v1+json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`registry answered HTTP ${response.status} for ${name}`);
  return (await response.json()) as Packument;
}

function latestOf(document: Packument, name: string): string {
  const latest = document["dist-tags"]?.latest;
  if (typeof latest !== "string" || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(latest)) {
    throw new Error(`registry names no usable latest version of ${name}`);
  }
  return latest;
}

/** The registry's newest release of the peer; throws rather than guess. */
async function newestRelease(registryUrl: string, name: string): Promise<string> {
  return latestOf(await packument(registryUrl, name), name);
}

const STABLE = /^(\d+)\.(\d+)\.(\d+)$/;
const parts = (version: string): number[] => STABLE.exec(version)!.slice(1).map(Number);
const compare = (a: number[], b: number[]): number => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;

/** Sorts stable x.y.z versions newest first. */
export const newestFirst = (a: string, b: string): number => compare(parts(b), parts(a));

/** Every stable release from `from`.0 up to the newest release, newest first; throws if there is none. */
export async function stableReleases(registryUrl: string, name: string, from: number): Promise<Release[]> {
  const document = await packument(registryUrl, name);
  const newest = latestOf(document, name).split("-")[0]!;
  const stable = Object.keys(document.versions ?? {})
    .filter((version) => STABLE.test(version) && parts(version)[0]! >= from && compare(parts(version), parts(newest)) <= 0)
    .sort(newestFirst);
  if (stable.length === 0) throw new Error(`registry lists no stable release of ${name} from ${from}.0`);
  return stable.map((version) => {
    const node = document.versions![version]!.engines?.node;
    return { version, ...(typeof node === "string" ? { node } : {}) };
  });
}

/** The latest patch of every stable minor from `from`.0 up to the newest release, newest first. */
export async function minorReleases(registryUrl: string, name: string, from: number): Promise<Release[]> {
  const minors = new Map<string, Release>();
  for (const release of await stableReleases(registryUrl, name, from)) {
    const minor = parts(release.version).slice(0, 2).join(".");
    if (!minors.has(minor)) minors.set(minor, release);
  }
  return [...minors.values()];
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
