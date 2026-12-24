import type { Hono } from "hono";
import { linkVersion } from "@workbench/protocol";
import type { PullCache } from "#src/api/state/pulls.js";
import type { WorkspaceStore } from "#src/api/state/workspace.js";

export function registerPulls(
  app: Hono,
  workspace: WorkspaceStore,
  pulls: PullCache,
) {
  app.get("/api/resources/pulls", (c) =>
    c.json({
      observations: pulls.snapshot(),
      linkVersion: linkVersion(workspace.get().sessions),
    }),
  );
}
