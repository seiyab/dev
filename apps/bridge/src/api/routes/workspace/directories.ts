import { validator } from "hono/validator";
import { Hono } from "hono";
import type { WorkspaceStore } from "#src/api/state/workspace.js";
import { choices } from "#src/api/state/directories.js";

export function workspaceDirectoriesRoute(
  workspace: Pick<WorkspaceStore, "get">,
  root: string,
) {
  const app = new Hono();
  return app.get(
    "/api/workspace/directories",
    validator("query", (_, c) => ({ q: c.req.query("q") ?? "" })),
    async (c) =>
      c.json(await choices(root, workspace.get(), c.req.valid("query").q)),
  );
}
