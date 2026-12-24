import assert from "node:assert/strict";
import { test } from "node:test";
import { ecq } from "@seiyab/ecq";
import { queries } from "#src/api.js";
import { client, AuthenticationError } from "#src/client.js";

test("nested query factories defer requests, encode paths and parse JSON", async (t) => {
  const data = [
    { directory: "/app/a b", path: "a b", recent: false, open: false },
  ];
  const fetchMock = t.mock.method(globalThis, "fetch", async () =>
    Response.json(data),
  );
  const args = { query: { q: "a b&c" } };
  const query = queries.workspace.directories(args);
  assert.deepEqual(query.queryKey, [
    ...ecq.keyOf(queries.workspace),
    "directories",
    [args],
  ]);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.deepEqual(await query.queryFn(), data);
  assert.equal(
    fetchMock.mock.calls[0].arguments[0],
    "/api/workspace/directories?q=a+b%26c",
  );
  assert.equal(
    client.workspace.directories.$path(args),
    "/api/workspace/directories?q=a+b%26c",
  );
  assert.equal(client.workspace.$get, client.workspace.$get);
});

test("RPC preserves authentication errors and bridge messages", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("expired", { status: 401 }),
  );
  await assert.rejects(queries.workspace.get().queryFn(), AuthenticationError);
  mock.mock.mockImplementation(
    async () => new Response("Workspace changed", { status: 409 }),
  );
  await assert.rejects(
    client.sessions.$post({ json: { directory: "app", revision: 1 } }),
    /Workspace changed/,
  );
});

// These calls are checked by TypeScript only.
function checkContract() {
  // @ts-expect-error unknown endpoint
  client.workspace.unknown.$get();
  // @ts-expect-error wrong method
  client.sessions.$get();
  // @ts-expect-error missing revision
  client.sessions.$post({ json: { directory: "app" } });
  // @ts-expect-error missing path parameter
  client.sessions[":id"].select.$post({ json: { revision: 1 } });
  // @ts-expect-error success payload is a workspace
  client.workspace.$get().then((state) => state.unknown);
}
void checkContract;
