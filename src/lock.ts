// One night at a time. The lock is a SQLite write lock, which the kernel drops if the process is killed.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Returns a release function, or undefined when another process holds the lock. */
export function acquireLock(file: string): (() => void) | undefined {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    db.close();
    if (/database is locked/.test((error as Error).message)) return undefined;
    throw error;
  }
  return () => db.close();
}
