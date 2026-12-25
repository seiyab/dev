import { validator } from "hono/validator";
import { Hono } from "hono";
import type { WorkspaceStore } from "#src/api/state/workspace.js";
import { canonical } from "#src/api/state/directories.js";
import { branches } from "#src/api/state/git.js";

export function sessionBranchesRoute(
  workspace: Pick<WorkspaceStore, "get">,
  root: string,
) {
  const app = new Hono();
  return app.get(
    "/api/sessions/branches",
    validator("query", (_, c) => ({ id: c.req.query("id") ?? "" })),
    async (c) => {
      const { id } = c.req.valid("query");
      const paths = workspace
        .get()
        .sessions.filter((s) => !id || s.id === id)
        .map((s) => canonical(root, s.directory))
        .filter((path): path is string => !!path);
      return c.json(await branches(paths));
    },
  );
}
