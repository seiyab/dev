import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  rememberDirectory,
  type WorkspaceStore,
} from "#src/api/state/workspace.js";
import type { TerminalState } from "#src/api/state/terminals.js";
import { sessionRequest } from "./request.js";
import { randomBytes } from "node:crypto";
import { canonical } from "#src/api/state/directories.js";
import { MAX_TERMINALS, pullUrl } from "@workbench/protocol";
import type { PullCache } from "#src/api/state/pulls.js";
import { updateLinks } from "#src/api/state/links.js";
export function registerCreateSession(
  app: Hono,
  {
    workspace,
    terminalState,
    root,
    pulls,
  }: {
    workspace: WorkspaceStore;
    terminalState: TerminalState;
    root: string;
    pulls: PullCache;
  },
) {
  app.post("/api/sessions", bodyLimit({ maxSize: 4096 }), async (c) => {
    const body = await c.req.json().catch(() => null);
    if (body?.action === "link" || body?.action === "unlink") {
      if (terminalState.deletingSession)
        return c.text("Session deletion in progress", 409);
      const state = workspace.get();
      const session = state.sessions.find((s) => s.id === body.id);
      if (!session) return c.text("Unknown session", 404);
      const item = pullUrl(body.url);
      if (!item) return c.text("Enter a GitHub pull request URL", 400);
      if (body.linkRevision !== session.linkRevision)
        return c.text("Links changed. Reload to continue.", 409);
      const add = body.action === "link";
      if (session.pulls.includes(item.url) === add) return c.json(state);
      let summary;
      if (add) {
        if (session.pulls.length >= 32)
          return c.text("Session already has 32 pull requests", 400);
        summary = await pulls.refresh(item.url);
        if (!summary)
          return c.text(
            "PR unavailable. Check the URL and repository grant.",
            400,
          );
      }
      const current = workspace.get().sessions.find((s) => s.id === session.id);
      if (
        !current ||
        current.linkRevision !== session.linkRevision ||
        terminalState.deletingSession
      )
        return c.text("Links changed. Retry linking.", 409);
      const updated = updateLinks(workspace, current, item.url, add);
      if (summary) pulls.remember(item.url, summary);
      return c.json(updated);
    }
    const state = sessionRequest(c, body, workspace, terminalState);
    if (state instanceof Response) return state;
    if (
      body.name !== undefined &&
      (typeof body.name !== "string" ||
        !body.name.trim() ||
        body.name.trim().length > 80)
    )
      return c.text("Invalid session name", 400);
    const directory =
      typeof body.directory === "string" &&
      body.directory &&
      canonical(root, body.directory);
    if (!directory)
      return c.text("Choose an existing directory within the workspace", 400);
    const existing = state.sessions.find(
      (s) =>
        s.directory === directory || canonical(root, s.directory) === directory,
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
    if (state.sessions.length >= 64 || state.terminals.length >= MAX_TERMINALS)
      return c.text("Session or terminal limit reached", 409);
    const id = randomBytes(16).toString("hex");
    const terminal = {
      id: randomBytes(16).toString("hex"),
      title: "Terminal 1",
      started: false,
      sessionId: id,
    };
    const layout = {
      root: { type: "terminal" as const, id: terminal.id },
      activeId: terminal.id,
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
  });
}
