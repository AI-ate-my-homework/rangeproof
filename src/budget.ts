// Nightly caps on Tirion runs and estimated USD, kept in SQLite so restarts and parallel jobs agree.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface BudgetOptions {
  file: string;
  maxRuns: number;
  maxUsd: number;
  /** Charged for a run until its real cost is known, and kept if it never is. */
  reserveUsdPerRun: number;
  now?: () => Date;
}

export type Reservation = { ok: true; alreadyReserved: boolean } | { ok: false; reason: string };

export interface Spent {
  runs: number;
  usd: number;
}

/** A night runs from noon to noon UTC, so work crossing midnight shares one cap. */
function nightOf(date: Date): string {
  return new Date(date.getTime() - 12 * 3_600_000).toISOString().slice(0, 10);
}

const amount = (value: number) => Number.isFinite(value) && value >= 0;

function withDb<T>(file: string, use: (db: DatabaseSync) => T): T {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("CREATE TABLE IF NOT EXISTS runs (key TEXT PRIMARY KEY, night TEXT NOT NULL, usd REAL NOT NULL)");
    db.exec("BEGIN IMMEDIATE");
    const result = use(db);
    db.exec("COMMIT");
    return result;
  } finally {
    db.close(); // rolls back an unfinished transaction
  }
}

function totals(db: DatabaseSync, night: string): Spent {
  const row = db.prepare("SELECT COUNT(*) AS runs, TOTAL(usd) AS usd FROM runs WHERE night = ?").get(night)!;
  return { runs: Number(row.runs), usd: Number(row.usd) };
}

export function createBudget(options: BudgetOptions) {
  const { file, maxRuns, maxUsd, reserveUsdPerRun, now = () => new Date() } = options;
  if (![maxRuns, maxUsd, reserveUsdPerRun].every(amount)) throw new Error("budget limits must be finite and >= 0");

  function admit(db: DatabaseSync, key: string): Reservation {
    if (db.prepare("SELECT 1 FROM runs WHERE key = ?").get(key)) return { ok: true, alreadyReserved: true };
    const night = nightOf(now());
    const spent = totals(db, night);
    if (spent.runs + 1 > maxRuns) return { ok: false, reason: `nightly run cap ${maxRuns} reached` };
    if (spent.usd + reserveUsdPerRun > maxUsd) return { ok: false, reason: `nightly cap of $${maxUsd} reached` };
    db.prepare("INSERT INTO runs (key, night, usd) VALUES (?, ?, ?)").run(key, night, reserveUsdPerRun);
    return { ok: true, alreadyReserved: false };
  }

  return {
    /** Call before each run; runKey names one attempt, e.g. "<jobId>-2". An unreadable store refuses. */
    reserve(runKey: string): Reservation {
      try {
        return withDb(file, (db) => admit(db, runKey));
      } catch (error) {
        return { ok: false, reason: `budget unknown: ${(error as Error).message}` };
      }
    },
    /** Replaces the reservation with the estimated cost; an unknown cost keeps the reservation. */
    settle(runKey: string, costUsd: number | null): void {
      if (costUsd === null || !amount(costUsd)) return;
      withDb(file, (db) => db.prepare("UPDATE runs SET usd = ? WHERE key = ?").run(costUsd, runKey));
    },
    spentTonight(): Spent {
      return withDb(file, (db) => totals(db, nightOf(now())));
    },
  };
}
