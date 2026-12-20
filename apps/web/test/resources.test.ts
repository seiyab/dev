import assert from "node:assert/strict";
import { test } from "node:test";
import type { PullSummary, PullObservations } from "@workbench/protocol";
import { latestLinks, pullResources } from "../src/pulls.js";
import { serviceResource } from "../src/resource.js";

const url = "https://github.com/demo/repo/pull/1";
const now = 200000;
function observation(fields: Partial<PullSummary> = {}) {
  const value: PullSummary = {
    title: "Fix",
    state: "open",
    headOid: "a".repeat(40),
    review: "approved",
    checks: "passed",
    ...fields,
  };
  return { value, observedAt: now };
}
test("PR badges prioritize requested changes and draft failures over waiting and historical failures", () => {
  const urls = [url, url + "2", url + "3", url + "4", url + "5"];
  const data: PullObservations = {
    [url]: observation({ state: "merged", checks: "failed" }),
    [urls[1]]: observation(),
    [urls[2]]: observation({ checks: "pending" }),
    [urls[3]]: observation({ state: "draft", checks: "failed" }),
    [urls[4]]: observation({ review: "changes requested" }),
  };
  const result = pullResources(urls, { data, isError: false }, false, now);
  assert.deepEqual(
    result.map((p) => [p.label, p.status]),
    [
      ["#15", "attention"],
      ["#14", "attention"],
      ["#13", "pending"],
      ["#12", "success"],
      ["#1", "completed"],
    ],
  );
  assert.equal(result.at(-1)?.description, "merged");
  assert.deepEqual(result.at(-1)?.actions, [
    { type: "open", url },
    { type: "copy", text: url },
    { type: "unlink", url },
  ]);
});
test("stale, paused and failed observations never show success", () => {
  const data = { [url]: observation() };
  const query = { data, isError: false };
  for (const resource of [
    pullResources([url], query, false, now + 180001),
    pullResources([url], query, true, now),
    pullResources([url], { data, isError: true }, false, now),
  ])
    assert.equal(resource[0].status, "unknown");
  const other = url.replace("demo", "other");
  assert.deepEqual(
    pullResources([url, other], query, false, now).map((p) => p.label),
    ["demo/repo #1", "other/repo #1"],
  );
});
test("only a forwarded service exposes an open action", () => {
  const row = {
    id: "listener",
    sessionId: "session",
    terminalId: "term",
    processName: "server",
    address: "::",
    port: 5173,
    canForward: true,
  };
  assert.deepEqual(serviceResource(row).actions, [
    { type: "focus", terminalId: "term" },
    { type: "copy", text: "[::1]:5173" },
    { type: "forward", listenerId: "listener" },
  ]);
  const forward = { id: "forward", url: "http://localhost:3000" };
  assert.deepEqual(
    serviceResource({ ...row, forward }).actions.map((a) => a.type),
    ["open", "focus", "copy", "stop-forward"],
  );
});

test("a first automatic link appears on refresh without undoing a newer unlink", () => {
  const session = { id: "work", pulls: [], linkRevision: 0 };
  const query = {
    data: {},
    isError: false,
    links: { work: { pulls: [url], linkRevision: 1 } },
  };
  assert.deepEqual(latestLinks(session, query).pulls, [url]);
  assert.deepEqual(
    latestLinks({ ...session, linkRevision: 2 }, query).pulls,
    [],
  );
  assert.deepEqual(
    latestLinks({ ...session, id: "elsewhere" }, query).pulls,
    [],
  );
});
