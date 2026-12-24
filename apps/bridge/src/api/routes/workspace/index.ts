import { Hono } from "hono";
import type { WorkspaceStore } from "#src/api/state/workspace.js";

export function getWorkspaceRoute({
  workspace,
}: {
  workspace: Pick<WorkspaceStore, "get">;
}) {
  const app = new Hono();
  return app.get("/api/workspace", (c) => c.json(workspace.get()));
}
