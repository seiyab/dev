import type { Hono } from "hono";
import type { WorkspaceStore } from "#src/api/state/workspace.js";
import { canonical } from "#src/api/state/directories.js";
import { branches } from "#src/api/state/git.js";

export function registerSessionBranches(
  app: Hono,
  workspace: Pick<WorkspaceStore, "get">,
  root: string,
) {
  app.get("/api/sessions/branches", async (c) => {
    const id = c.req.query("id");
    const paths = workspace
      .get()
      .sessions.filter((s) => !id || s.id === id)
      .map((s) => canonical(root, s.directory))
      .filter((path): path is string => !!path);
    return c.json(await branches(paths));
  });
}
