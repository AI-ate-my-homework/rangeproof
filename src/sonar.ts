// SonarQube Cloud merge gate. Only an explicit OK for the exact head commit is a pass.
import { setTimeout as delay } from "node:timers/promises";

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface SonarOptions {
  fetch?: typeof fetch;
  clock?: Clock;
  /** Sent as a bearer token only when set. Defaults to SONAR_TOKEN. */
  token?: string;
  baseUrl?: string;
  timeoutMs?: number;
  pollMs?: number;
  /** Attempts per HTTP request, including the first. */
  attempts?: number;
  backoffMs?: number;
}

export interface PullRequestRef {
  projectKey: string;
  pullRequest: number | string;
}

export interface GateResult {
  /** Only "pass" allows a merge; "not-proven" blocks it exactly like "fail". */
  verdict: "pass" | "fail" | "not-proven";
  reason: string;
  headSha: string;
  conditions: unknown[];
}

export interface SonarIssue {
  key: string;
  rule?: string;
  severity?: string;
  type?: string;
  component?: string;
  line?: number;
  message?: string;
}

export type IssuesResult = { ok: true; issues: SonarIssue[] } | { ok: false; reason: string };

interface PullRequestList {
  pullRequests?: { key?: string; commit?: { sha?: string } }[];
}
interface GateStatus {
  projectStatus?: { status?: string; conditions?: unknown[] };
}
interface IssuePage {
  paging?: { total?: number };
  issues?: SonarIssue[];
}

type Get = <T>(path: string, params: Record<string, string>) => Promise<T>;

const PAGE_SIZE = 500;
// The issue search API does not page past this many results.
const MAX_ISSUES = 10_000;

class HttpError extends Error {
  status: number;
  constructor(status: number, path: string) {
    super(`HTTP ${status} from ${path}`);
    this.status = status;
  }
}

const transient = (error: unknown) => !(error instanceof HttpError) || error.status === 429 || error.status >= 500;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createSonarClient(options: SonarOptions = {}) {
  const {
    fetch: fetchFn = fetch,
    clock = { now: Date.now, sleep: (ms: number) => delay(ms) },
    token = process.env.SONAR_TOKEN,
    baseUrl = "https://sonarcloud.io",
    timeoutMs = 600_000,
    pollMs = 10_000,
    attempts = 4,
    backoffMs = 1000,
  } = options;
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  async function once<T>(path: string, params: Record<string, string>): Promise<T> {
    const url = `${baseUrl}${path}?${new URLSearchParams(params)}`;
    const response = await fetchFn(url, { headers, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new HttpError(response.status, path);
    return (await response.json()) as T;
  }

  const get: Get = async <T>(path: string, params: Record<string, string>) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await once<T>(path, params);
      } catch (error) {
        if (attempt >= attempts || !transient(error)) throw error;
        await clock.sleep(backoffMs * 2 ** (attempt - 1));
      }
    }
  };

  async function analyzedSha({ projectKey, pullRequest }: PullRequestRef): Promise<string | undefined> {
    const list = await get<PullRequestList>("/api/project_pull_requests/list", { project: projectKey });
    return list.pullRequests?.find((entry) => entry.key === String(pullRequest))?.commit?.sha;
  }

  /** The gate for headSha, or undefined while that commit has not been analyzed. */
  async function readGate(ref: PullRequestRef, headSha: string): Promise<GateResult | { seen?: string }> {
    const seen = await analyzedSha(ref);
    if (seen !== headSha) return { seen };
    const gate = await get<GateStatus>("/api/qualitygates/project_status", {
      projectKey: ref.projectKey,
      pullRequest: String(ref.pullRequest),
    });
    // The gate endpoint names no commit, so make sure no newer analysis landed in between.
    const after = await analyzedSha(ref);
    if (after !== headSha) return { seen: after };
    return judge(gate, headSha);
  }

  async function waitForGate(ref: PullRequestRef & { headSha: string }): Promise<GateResult> {
    const { headSha } = ref;
    const unproven = (reason: string): GateResult => ({ verdict: "not-proven", reason, headSha, conditions: [] });
    if (!headSha) return unproven("no head sha given");
    const deadline = clock.now() + timeoutMs;
    try {
      for (;;) {
        const result = await readGate(ref, headSha);
        if ("verdict" in result) return result;
        if (clock.now() + pollMs > deadline) {
          const state = result.seen ? `stale sha: last analysis is ${result.seen}` : "no analysis found";
          return unproven(`timeout, ${state}`);
        }
        await clock.sleep(pollMs);
      }
    } catch (error) {
      return unproven(message(error));
    }
  }

  async function openIssues(ref: PullRequestRef): Promise<IssuesResult> {
    try {
      return await allIssues(get, ref);
    } catch (error) {
      return { ok: false, reason: message(error) };
    }
  }

  return { waitForGate, openIssues };
}

function judge(gate: GateStatus, headSha: string): GateResult {
  const status = gate.projectStatus?.status;
  let verdict: GateResult["verdict"] = "not-proven";
  if (status === "OK") verdict = "pass";
  if (status === "ERROR") verdict = "fail";
  return {
    verdict,
    reason: `quality gate status ${status ?? "missing"}`,
    headSha,
    conditions: gate.projectStatus?.conditions ?? [],
  };
}

async function allIssues(get: Get, { projectKey, pullRequest }: PullRequestRef): Promise<IssuesResult> {
  const issues: SonarIssue[] = [];
  for (let page = 1; ; page++) {
    const body = await get<IssuePage>("/api/issues/search", {
      componentKeys: projectKey,
      pullRequest: String(pullRequest),
      issueStatuses: "OPEN,CONFIRMED",
      ps: String(PAGE_SIZE),
      p: String(page),
    });
    const total = body.paging?.total;
    if (total === undefined || !body.issues) return { ok: false, reason: "malformed issue page" };
    if (total > MAX_ISSUES) return { ok: false, reason: `${total} issues exceed the API paging limit` };
    issues.push(...body.issues);
    if (issues.length >= total) return { ok: true, issues };
    if (body.issues.length === 0) return { ok: false, reason: `only ${issues.length} of ${total} issues returned` };
  }
}
