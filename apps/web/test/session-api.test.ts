import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/preact-query";
import {
  createSessionMutationOptions,
  deleteSessionMutationOptions,
  selectSessionMutationOptions,
  linkSessionPullMutationOptions,
  unlinkSessionPullMutationOptions,
  workspaceQuery,
} from "#src/api.js";

test("session mutations send scoped requests and cache the workspace response", async (t) => {
  const client = new QueryClient();
  const mutations = client.getMutationCache();
  const calls: unknown[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      calls.push([init.method, path, JSON.parse(String(init.body))]);
      return Response.json({ revision: calls.length });
    },
  );
  const id = "project";
  const url = "https://github.com/Demo/Repo/pull/42";
  await mutations
    .build(client, createSessionMutationOptions)
    .execute({ directory: "app", revision: 0 });
  await mutations
    .build(client, selectSessionMutationOptions)
    .execute({ id, terminalId: "t", revision: 1 });
  await mutations
    .build(client, linkSessionPullMutationOptions)
    .execute({ id, url, linkRevision: 0 });
  await mutations
    .build(client, unlinkSessionPullMutationOptions)
    .execute({ id, url, linkRevision: 1 });
  await mutations
    .build(client, deleteSessionMutationOptions)
    .execute({ id, revision: 2 });
  assert.deepEqual(calls, [
    ["POST", "/api/sessions", { directory: "app", revision: 0 }],
    ["POST", "/api/sessions/project/select", { terminalId: "t", revision: 1 }],
    ["POST", "/api/sessions/project/pulls", { url, linkRevision: 0 }],
    ["DELETE", "/api/sessions/project/pulls/demo/repo/42", { linkRevision: 1 }],
    ["DELETE", "/api/sessions/project", { revision: 2 }],
  ]);
  assert.deepEqual(client.getQueryData(workspaceQuery().queryKey), {
    revision: 5,
  });
});
