import { validator } from "hono/validator";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  rememberDirectory,
  type WorkspaceStore,
} from "#src/api/state/workspace.js";
import type { TerminalState } from "#src/api/state/terminals.js";
import { sessionRequest } from "./request.js";
import { randomBytes } from "node:crypto";
import { canonical } from "#src/api/state/directories.js";
import { MAX_TERMINALS, createPane } from "@workbench/protocol";

export function createSessionRoute({
  workspace,
  terminalState,
  root,
}: {
  workspace: WorkspaceStore;
  terminalState: TerminalState;
  root: string;
}) {
  const app = new Hono();
  return app.post(
    "/api/sessions",
    bodyLimit({ maxSize: 4096 }),
    validator("json", (body: Record<string, unknown>, c) => {
      if (!body || typeof body.revision !== "number" || "action" in body)
        return c.text("Invalid request", 400);
      if (typeof body.directory !== "string")
        return c.text("Choose an existing directory within the workspace", 400);
      if (
        body.name !== undefined &&
        (typeof body.name !== "string" ||
          !body.name.trim() ||
          body.name.trim().length > 80)
      )
        return c.text("Invalid session name", 400);
      return {
        revision: body.revision,
        directory: body.directory,
        ...(body.name !== undefined ? { name: body.name } : {}),
      };
    }),
    async (c) => {
      const body = c.req.valid("json");
      const state = sessionRequest(c, body, workspace, terminalState);
      if (state instanceof Response) return state;
      const directory = body.directory && canonical(root, body.directory);
      if (!directory)
        return c.text("Choose an existing directory within the workspace", 400);
      const existing = state.sessions.find(
        (s) =>
          s.directory === directory ||
          canonical(root, s.directory) === directory,
      );
      if (existing)
        return c.json(
          workspace.update({
            ...state,
            selectedSessionId: existing.id,
            layout: existing.layout,
            recentDirectories: rememberDirectory(state, directory),
          }),
        );
      if (
        state.sessions.length >= 64 ||
        state.terminals.length >= MAX_TERMINALS
      )
        return c.text("Session or terminal limit reached", 409);
      const id = randomBytes(16).toString("hex");
      const terminal = {
        id: randomBytes(16).toString("hex"),
        title: "Terminal 1",
        started: false,
        sessionId: id,
      };
      const pane = createPane({ kind: "terminal", terminalId: terminal.id });
      const layout = {
        root: pane,
        activeId: pane.id,
        zoomedId: null,
      };
      return c.json(
        workspace.update({
          ...state,
          selectedSessionId: id,
          recentDirectories: rememberDirectory(state, directory),
          layout,
          terminals: [...state.terminals, terminal],
          sessions: [
            ...state.sessions,
            {
              id,
              name: body.name?.trim(),
              directory,
              pulls: [],
              linkRevision: 0,
              layout,
            },
          ],
        }),
        201,
      );
    },
  );
}
