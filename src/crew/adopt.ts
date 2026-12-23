// Looks on our fork for what an earlier night already pushed for this job, so it is not fixed twice.
import type { Target } from "../targets.ts";
import { type Checkouts, ensureClone, forkBranches, isJobWork, type RemoteBranch } from "./repo.ts";

export interface Adoption {
  summary: string;
  /** Where this night pushes work of its own: a name no branch on the fork has. */
  branch: string;
  /** An earlier night's work on the current base, to be verified again before anything else. */
  head?: RemoteBranch;
}

/** 1 for the job's first branch name, N for "-rN", undefined for anything else. */
function roundOf(first: string, name: string): number | undefined {
  if (name === first) return 1;
  const suffix = name.startsWith(`${first}-r`) ? name.slice(first.length + 2) : "";
  return /^\d+$/.test(suffix) ? Number(suffix) : undefined;
}

export async function findEarlier(crew: Checkouts, target: Target, jobId: string, base: string): Promise<Adoption> {
  const first = `rangeproof/${jobId}`;
  const found = (await forkBranches(crew, target, [first, `${first}-r*`]))
    .flatMap((branch) => {
      const round = roundOf(first, branch.name);
      return round === undefined ? [] : [{ ...branch, round }];
    })
    .sort((a, b) => b.round - a.round);
  if (found.length === 0) return { summary: "no earlier branch for this job", branch: first };
  const branch = `${first}-r${found[0]!.round + 1}`;
  const repo = await ensureClone(crew, target, base);
  for (const { name, sha } of found) {
    if (await isJobWork(crew, repo, base, { name, sha }, jobId)) {
      return { summary: `adopted from an earlier night: ${name} at ${sha}`, branch, head: { name, sha } };
    }
  }
  const names = found.map(({ name }) => name).join(", ");
  return { summary: `not adopted, stale base or not this job's work: ${names}; new work goes to ${branch}`, branch };
}
