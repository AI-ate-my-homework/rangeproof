// What the night knows: jobs and the facts recorded about them. The report is built from this and the log.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type JobKind = "probe" | "fix" | "sweep" | "patch";
export type JobStatus = "queued" | "done" | "merged" | "skipped" | "parked" | "superseded";

export interface Job<T = unknown> {
  id: string;
  kind: JobKind;
  target: string;
  status: JobStatus;
  /** Why it ended this way; empty while queued. */
  reason: string;
  input: T;
}

export type Facts = ReturnType<typeof openFacts>;

const SCHEMA = `
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, kind TEXT NOT NULL, target TEXT NOT NULL,
  status TEXT NOT NULL, reason TEXT NOT NULL, input TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS facts (job TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (job, key));
`;

type Row = Record<string, unknown>;

/** Probes find the work, fixes do it, sweep steps fill the time that is left, and patch sweeps come last. */
const RANK: Record<JobKind, number> = { probe: 0, fix: 1, sweep: 2, patch: 3 };

const sizeOf = (job: Job): number => (job.input as { size?: number }).size ?? 0;

const toJob = <T>(row: Row): Job<T> => ({ ...(row as unknown as Job<T>), input: JSON.parse(String(row.input)) as T });

export function openFacts(stateDir: string) {
  mkdirSync(stateDir, { recursive: true });
  const db = new DatabaseSync(join(stateDir, "facts.db"));
  db.exec(SCHEMA);

  function get<T>(job: string, key: string): T | undefined {
    const row = db.prepare("SELECT value FROM facts WHERE job = ? AND key = ?").get(job, key);
    return row ? (JSON.parse(String(row.value)) as T) : undefined;
  }

  function set(job: string, key: string, value: unknown): void {
    db.prepare("INSERT OR REPLACE INTO facts (job, key, value) VALUES (?, ?, ?)").run(job, key, JSON.stringify(value));
  }

  function jobs<T = unknown>(): Job<T>[] {
    return db.prepare("SELECT * FROM jobs ORDER BY rowid").all().map((row) => toJob<T>(row));
  }

  return {
    get,
    set,
    jobs,
    job<T>(id: string): Job<T> | undefined {
      const row = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id);
      return row ? toJob<T>(row) : undefined;
    },
    /** Returns false when the job already exists. */
    add(job: Pick<Job, "id" | "kind" | "target" | "input">): boolean {
      const insert = "INSERT OR IGNORE INTO jobs VALUES (?, ?, ?, 'queued', '', ?)";
      return db.prepare(insert).run(job.id, job.kind, job.target, JSON.stringify(job.input)).changes > 0;
    },
    /** Ends a queued job. The first ending stands. */
    end(id: string, status: Exclude<JobStatus, "queued">, reason: string): void {
      db.prepare("UPDATE jobs SET status = ?, reason = ? WHERE id = ? AND status = 'queued'").run(status, reason, id);
    },
    /** The queued job to run: by kind, then smallest first, then oldest. */
    next: (): Job | undefined =>
      jobs()
        .filter((job) => job.status === "queued")
        .sort((a, b) => RANK[a.kind] - RANK[b.kind] || sizeOf(a) - sizeOf(b))[0],
    close: () => db.close(),
  };
}
