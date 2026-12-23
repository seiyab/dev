import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  rememberDirectory,
  type WorkspaceStore,
} from "#src/api/state/workspace.js";
import type { TerminalState } from "#src/api/state/terminals.js";
import { sessionRequest } from "./request.js";
import {
  paneIds,
  parseLayout,
  split,
  type Layout,
  type TerminalResource,
} from "@workbench/protocol";

function focusTerminal(
  layout: Layout,
  terminalId: string,
  terminals: TerminalResource[],
) {
  const leaves = paneIds(layout.root);
  if (leaves.includes(terminalId)) {
    return {
      ...layout,
      activeId: terminalId,
      zoomedId: layout.zoomedId ? terminalId : null,
    };
  }
  // Try the active pane first, then other panes if its split is too deep.

  for (const target of new Set([layout.activeId, ...leaves])) {
    const reopened = parseLayout(
      {
        root: split(layout.root, target, terminalId, "x"),
        activeId: terminalId,
        zoomedId: null,
      },
      terminals,
    );
    if (reopened) return reopened;
  }
}

export function registerSelectSession(
  app: Hono,
  {
    workspace,
    terminalState,
  }: { workspace: WorkspaceStore; terminalState: TerminalState },
) {
  app.post(
    "/api/sessions/:id/select",
    bodyLimit({ maxSize: 4096 }),
    async (c) => {
      const body = await c.req.json().catch(() => null);
      const state = sessionRequest(c, body, workspace, terminalState);
      if (state instanceof Response) return state;
      const session = state.sessions.find((s) => s.id === c.req.param("id"));
      if (!session) return c.text("Unknown session", 404);
      let layout = session.layout;
      if (body.terminalId !== undefined) {
        const terminals = state.terminals.filter(
          (t) => t.sessionId === session.id,
        );
        const terminal = terminals.find(
          (t) => t.id === body.terminalId && t.started,
        );
        if (!terminal) return c.text("Agent terminal is unavailable", 409);

        const focused = focusTerminal(layout, terminal.id, terminals);
        if (!focused)
          return c.text(
            "Close a pane in this session before reopening the agent terminal",
            409,
          );
        layout = focused;
      }
      return c.json(
        workspace.update({
          ...state,
          selectedSessionId: session.id,
          recentDirectories: rememberDirectory(state, session.directory),
          layout,
        }),
      );
    },
  );
}
