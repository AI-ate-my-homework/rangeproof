// Omega model provider that asks the installed `claude` CLI, in print mode with no tools, for one reply.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelRequest, ModelResponse, ModelUsage } from "@future-agi/omega-core";
import { RetryLater } from "./retry.ts";
import { RATE_LIMIT, REQUIRED_MODEL } from "./tirion.ts";

export interface ClaudeOptions {
  claudeBin?: string;
  timeoutMs?: number;
}

export interface ClaudeReply {
  text: string;
  costUsd: number | null;
  usage: ModelUsage | undefined;
}

interface CliResult {
  type?: string;
  is_error?: boolean;
  result?: unknown;
  total_cost_usd?: number;
  usage?: { input_tokens?: number; output_tokens?: number };
  modelUsage?: Record<string, unknown>;
}

const FLAGS = [
  "--print",
  ...["--output-format", "json"],
  ...["--model", REQUIRED_MODEL],
  ...["--tools", ""],
  "--safe-mode",
  "--strict-mcp-config",
  "--no-session-persistence",
];

function parse(stdout: string): CliResult | undefined {
  try {
    return JSON.parse(stdout) as CliResult;
  } catch {
    return undefined;
  }
}

/** The reply, only if it succeeded and every model that served it is the required one. */
export function readReply(exitCode: number | null, stdout: string, stderr: string): ClaudeReply {
  const reply = parse(stdout);
  if (exitCode !== 0 || reply?.type !== "result" || reply.is_error !== false || typeof reply.result !== "string") {
    const detail = `${typeof reply?.result === "string" ? reply.result : ""}\n${stderr}`.trim();
    if (RATE_LIMIT.test(detail)) throw new RetryLater(`claude: ${detail.slice(0, 300)}`);
    throw new Error(`claude gave no usable reply (exit ${exitCode}): ${detail.slice(0, 300)}`);
  }
  const served = Object.keys(reply.modelUsage ?? {});
  if (served.length === 0 || served.some((model) => model !== REQUIRED_MODEL)) {
    throw new Error(`reply refused: served by ${served.join(", ") || "an unnamed model"}, not ${REQUIRED_MODEL}`);
  }
  const { input_tokens: inputTokens, output_tokens: outputTokens } = reply.usage ?? {};
  const usage = inputTokens === undefined || outputTokens === undefined ? undefined : { inputTokens, outputTokens };
  return { text: reply.result, costUsd: reply.total_cost_usd ?? null, usage };
}

/** Runs the CLI in an empty directory with the prompt on stdin. */
export function askClaude(system: string, prompt: string, options: ClaudeOptions = {}): Promise<ClaudeReply> {
  const cwd = mkdtempSync(join(tmpdir(), "rangeproof-claude-"));
  const { SONAR_TOKEN: _sonar, GH_TOKEN: _gh, GITHUB_TOKEN: _github, ...env } = process.env;
  const child = spawn(options.claudeBin ?? "claude", [...FLAGS, "--system-prompt", system], {
    cwd,
    env,
    timeout: options.timeoutMs ?? 180_000,
    killSignal: "SIGKILL",
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  child.stdin.on("error", () => {}); // a child that exits early is reported by its exit, not by the pipe
  child.stdin.end(prompt);
  return new Promise<ClaudeReply>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      try {
        resolve(readReply(code, stdout, stderr));
      } catch (error) {
        reject(error);
      }
    });
  }).finally(() => rmSync(cwd, { recursive: true, force: true }));
}

const textOf = (content: ModelRequest["messages"][number]["content"]): string =>
  typeof content === "string" ? content : content.map((part) => ("text" in part ? part.text : "")).join("");

/** The system and user text of an Omega request. */
export function promptOf({ messages }: ModelRequest): { system: string; prompt: string } {
  const pick = (system: boolean) =>
    messages.filter((message) => (message.role === "system") === system).map((message) => textOf(message.content));
  return { system: pick(true).join("\n\n"), prompt: pick(false).join("\n\n") };
}

export type Respond = (reply: ClaudeReply) => ModelResponse;
