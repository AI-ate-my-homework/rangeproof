// Child process for slowWork: node slowChild.ts <output-file> <milliseconds>
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { writeOnce } from "./once.ts";

const [output, ms] = process.argv.slice(2);
if (!output || !ms) throw new Error("usage: slowChild.ts <output-file> <milliseconds>");

// Work starts only after the parent has saved our pid. If it dies first, stdin closes empty.
if ((await text(process.stdin)) === "go") {
  writeOnce(`${output}.started`, "started\n"); // lets an observer tell "working" from "waiting for go"
  await sleep(Number(ms));
  writeOnce(output, "done\n");
}
