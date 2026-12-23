import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  rememberDirectory,
  type WorkspaceStore,
} from "#src/api/state/workspace.js";
import type { TerminalState } from "#src/api/state/terminals.js";
import { sessionRequest } from "./request.js";
import type { Tmux } from "#src/api/tmux.js";

export function registerDeleteSession(
  app: Hono,
  {
    workspace,
    terminalState,
    tmux,
  }: { workspace: WorkspaceStore; terminalState: TerminalState; tmux: Tmux },
) {
  app.delete("/api/sessions/:id", bodyLimit({ maxSize: 4096 }), async (c) => {
    const body = await c.req.json().catch(() => null);
    const state = sessionRequest(c, body, workspace, terminalState);
    if (state instanceof Response) return state;
    const session = state.sessions.find((s) => s.id === c.req.param("id"));
    if (!session) return c.text("Unknown session", 404);
    terminalState.deletingSession = true;
    const terminals = state.terminals.filter((t) => t.sessionId === session.id);
    terminals.forEach((t) => {
      terminalState.deleting.add(t.id);
      terminalState.controllers.get(t.id)?.();
    });
    try {
      for (const t of terminals) {
        try {
          await tmux.kill(t.id);
        } catch {
          if (await tmux.running(t.id))
            return c.text(
              "Unable to terminate session terminals. Retry deletion.",
              500,
            );
        }
      }
    } finally {
      terminals.forEach((t) => terminalState.deleting.delete(t.id));
      terminalState.deletingSession = false;
    }
    // Read again after terminating processes: attachment cleanup may have updated metadata.
    const current = workspace.get();
    const remaining = current.sessions.filter((s) => s.id !== session.id);
    const selected =
      current.selectedSessionId === session.id
        ? remaining[0]
        : remaining.find((s) => s.id === current.selectedSessionId);
    return c.json(
      workspace.update({
        ...current,
        sessions: remaining,
        recentDirectories: rememberDirectory(current, session.directory),
        terminals: current.terminals.filter((t) => t.sessionId !== session.id),
        selectedSessionId: selected?.id ?? null,
        layout: selected?.layout ?? {
          root: null,
          activeId: null,
          zoomedId: null,
        },
      }),
    );
  });
}
