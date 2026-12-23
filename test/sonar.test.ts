import assert from "node:assert/strict";
import { test } from "node:test";
import { createSonarClient, type SonarOptions } from "../src/sonar.ts";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const ref = { projectKey: "me_pkg", pullRequest: 7, headSha: HEAD };

const list = (sha: string) => ({ pullRequests: [{ key: "7", commit: { sha } }] });
const gate = (status: string) => ({ projectStatus: { status, conditions: [] } });

/** A fake fetch answering each endpoint from a queue (the last answer repeats), on a fake clock. */
function fake(routes: Record<string, unknown[]>, options: SonarOptions = {}) {
  let time = 0;
  const calls: { url: URL; headers: Record<string, string> }[] = [];
  const sleeps: number[] = [];
  const client = createSonarClient({
    token: "",
    timeoutMs: 100,
    pollMs: 30,
    backoffMs: 5,
    ...options,
    clock: { now: () => time, sleep: async (ms) => void (sleeps.push(ms), (time += ms)) },
    fetch: async (input, init) => {
      const url = new URL(String(input));
      calls.push({ url, headers: init?.headers as Record<string, string> });
      const queue = routes[url.pathname.split("/").at(-1)!]!;
      const next = queue.length > 1 ? queue.shift() : queue[0];
      if (next instanceof Error) throw next;
      return typeof next === "number" ? new Response("", { status: next }) : Response.json(next);
    },
  });
  return { client, calls, sleeps };
}

test("only OK passes, ERROR fails, anything else is not-proven", async () => {
  for (const [status, verdict] of [["OK", "pass"], ["ERROR", "fail"], ["NONE", "not-proven"], ["WARN", "not-proven"]]) {
    const { client } = fake({ list: [list(HEAD)], project_status: [gate(status!)] });
    assert.equal((await client.waitForGate(ref)).verdict, verdict, status);
  }
});

test("a stale sha is never judged and times out as not-proven", async () => {
  const { client, calls } = fake({ list: [list(OLD)], project_status: [gate("OK")] });
  const result = await client.waitForGate(ref);
  assert.equal(result.verdict, "not-proven");
  assert.match(result.reason, /stale sha/);
  assert.equal(calls.filter((c) => c.url.pathname.endsWith("project_status")).length, 0);
});

test("waits for the head commit to be analyzed", async () => {
  const { client, sleeps } = fake({ list: [list(OLD), list(HEAD)], project_status: [gate("OK")] });
  assert.equal((await client.waitForGate(ref)).verdict, "pass");
  assert.deepEqual(sleeps, [30]);
});

test("a gate read while the analyzed commit changes is discarded", async () => {
  const { client } = fake({ list: [list(HEAD), list(OLD)], project_status: [gate("OK")] });
  assert.equal((await client.waitForGate(ref)).verdict, "not-proven");
});

test("HTTP errors are retried a bounded number of times with backoff", async () => {
  const down = fake({ list: [503] });
  assert.equal((await down.client.waitForGate(ref)).verdict, "not-proven");
  assert.equal(down.calls.length, 4);
  assert.deepEqual(down.sleeps, [5, 10, 20]);

  const forbidden = fake({ list: [403] });
  assert.match((await forbidden.client.waitForGate(ref)).reason, /HTTP 403/);
  assert.equal(forbidden.calls.length, 1);

  const flaky = fake({ list: [new Error("reset"), list(HEAD)], project_status: [gate("OK")] });
  assert.equal((await flaky.client.waitForGate(ref)).verdict, "pass");
});

test("the token is sent only when set", async () => {
  for (const [token, header] of [["", undefined], ["t0k", "Bearer t0k"]]) {
    const { client, calls } = fake({ list: [list(HEAD)], project_status: [gate("OK")] }, { token });
    await client.waitForGate(ref);
    assert.equal(calls[0]!.headers.Authorization, header);
  }
});

test("openIssues pages through all open issues, and reports a short result as an error", async () => {
  const page = (total: number, ...keys: string[]) => ({ paging: { total }, issues: keys.map((key) => ({ key })) });
  const full = fake({ search: [page(2, "a"), page(2, "b")] });
  assert.deepEqual(await full.client.openIssues(ref), { ok: true, issues: [{ key: "a" }, { key: "b" }] });
  const query = full.calls[1]!.url.searchParams;
  assert.deepEqual(
    [query.get("componentKeys"), query.get("pullRequest"), query.get("issueStatuses"), query.get("p")],
    ["me_pkg", "7", "OPEN,CONFIRMED", "2"],
  );
  for (const answers of [[page(2, "a"), page(2)], [401], [{}]]) {
    assert.equal((await fake({ search: answers }).client.openIssues(ref)).ok, false);
  }
});
