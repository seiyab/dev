import type { Hono } from "hono";
import { linkVersion } from "@workbench/protocol";
import type { pullCache } from "../../state/pulls.js";
import type { workspaceStore } from "../../state/workspace.js";

export function registerPulls(
  app: Hono,
  workspace: ReturnType<typeof workspaceStore>,
  pulls: ReturnType<typeof pullCache>,
) {
  app.get("/api/resources/pulls", (c) =>
    c.json({
      observations: pulls.snapshot(),
      linkVersion: linkVersion(workspace.get().sessions),
    }),
  );
}
