import { Hono } from "hono";
import type { WorkspaceStore } from "#src/api/state/workspace.js";
import type { TerminalState } from "#src/api/state/terminals.js";
import type { AgentMonitor } from "#src/api/state/agents.js";
import type { Forwards } from "#src/api/state/forwards.js";
import type { PullCache } from "#src/api/state/pulls.js";
import { getWorkspaceRoute } from "#src/api/routes/workspace/index.js";
import { workspaceDirectoriesRoute } from "#src/api/routes/workspace/directories.js";
import { sessionBranchesRoute } from "#src/api/routes/sessions/branches.js";
import { agentsRoute } from "#src/api/routes/agents/index.js";
import { resourcesRoute } from "#src/api/routes/resources/index.js";
import { pullsRoute } from "#src/api/routes/resources/pulls.js";
import { createSessionRoute } from "#src/api/routes/sessions/index.js";
import { selectSessionRoute } from "#src/api/routes/sessions/$id.select.js";

export function createRpcRoutes({
  workspace,
  workspaceRoot,
  terminalState,
  agents,
  forwards,
  pulls,
}: {
  workspace: WorkspaceStore;
  workspaceRoot: string;
  terminalState: TerminalState;
  agents: AgentMonitor;
  forwards: Forwards;
  pulls: PullCache;
}) {
  return new Hono()
    .route("/", getWorkspaceRoute({ workspace }))
    .route("/", workspaceDirectoriesRoute(workspace, workspaceRoot))
    .route("/", sessionBranchesRoute(workspace, workspaceRoot))
    .route("/", agentsRoute(agents))
    .route("/", resourcesRoute(forwards))
    .route("/", pullsRoute(workspace, pulls))
    .route(
      "/",
      createSessionRoute({
        workspace,
        terminalState,
        root: workspaceRoot,
      }),
    )
    .route("/", selectSessionRoute({ workspace, terminalState }));
}

export type Api = ReturnType<typeof createRpcRoutes>;
