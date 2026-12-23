import type { Hono } from "hono";
import type { WorkspaceStore } from "#src/api/state/workspace.js";
import { choices } from "#src/api/state/directories.js";

export function registerWorkspaceDirectories(
  app: Hono,
  workspace: Pick<WorkspaceStore, "get">,
  root: string,
) {
  app.get("/api/workspace/directories", async (c) =>
    c.json(await choices(root, workspace.get(), c.req.query("q") ?? "")),
  );
}
