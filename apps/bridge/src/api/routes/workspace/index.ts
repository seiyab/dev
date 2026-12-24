import type { Hono } from "hono";
import type { WorkspaceStore } from "#src/api/state/workspace.js";

export function registerGetWorkspace(
  app: Hono,
  {
    workspace,
  }: {
    workspace: Pick<WorkspaceStore, "get">;
  },
) {
  app.get("/api/workspace", (c) => c.json(workspace.get()));
}
