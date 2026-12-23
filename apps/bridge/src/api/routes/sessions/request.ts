import type { Context } from "hono";
import type { WorkspaceStore } from "#src/api/state/workspace.js";
import type { TerminalState } from "#src/api/state/terminals.js";

export function sessionRequest(
  c: Context,
  body: unknown,
  workspace: WorkspaceStore,
  terminalState: TerminalState,
) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    "action" in body
  )
    return c.text("Invalid request", 400);
  if (terminalState.deletingSession)
    return c.text("Session deletion in progress", 409);
  const state = workspace.get();
  if (!("revision" in body) || body.revision !== state.revision)
    return c.text(
      "Workspace changed in another client. Reload to continue.",
      409,
    );
  return state;
}
