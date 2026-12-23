import { existsSync, linkSync, unlinkSync, writeFileSync } from "node:fs";

/** Atomically creates a complete file unless it exists. Returns true if this call created it. */
export function writeOnce(path: string, content: string): boolean {
  if (existsSync(path)) return false;
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, content);
  try {
    linkSync(temp, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  } finally {
    unlinkSync(temp);
  }
}
