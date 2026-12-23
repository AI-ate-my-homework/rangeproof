import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

export interface ChildRecord {
  pid: number;
  startTime: string;
  /** The child leads its own process group, which is stopped with it. */
  group?: boolean;
}

/** Atomically saves a child record so a restarted parent can find and stop the child. */
export function saveChild(path: string, record: ChildRecord): void {
  writeFileSync(`${path}.tmp`, JSON.stringify(record));
  renameSync(`${path}.tmp`, path);
}

/** Kernel start time of a live process (Linux only); undefined if gone or a zombie. */
export function processStartTime(pid: number): string | undefined {
  if (process.platform !== "linux") throw new Error("process start time needs Linux /proc");
  let stat: string;
  try {
    stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ESRCH") return undefined;
    throw error;
  }
  // Fields after the parenthesised command name, which may itself contain spaces.
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return fields[0] === "Z" ? undefined : fields[19];
}

/** SIGKILLs the recorded child (or its group) only if both pid and start time still match. */
export async function stopLeftover(record: ChildRecord): Promise<boolean> {
  if (processStartTime(record.pid) !== record.startTime) return false;
  try {
    process.kill(record.group ? -record.pid : record.pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
  for (let i = 0; i < 200; i++) {
    if (processStartTime(record.pid) !== record.startTime) return true;
    await sleep(25);
  }
  throw new Error(`child ${record.pid} did not exit`);
}
