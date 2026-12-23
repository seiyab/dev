import { updateLinks } from "#src/api/state/links.js";
import type { PullCache } from "#src/api/state/pulls.js";
import type { Hono } from "hono";
import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { canonical, choices, branches } from "./directories.js";
import { bodyLimit } from "hono/body-limit";
import {
  MAX_TERMINALS,
  pullUrl,
  paneIds,
  parseLayout,
  split,
} from "@workbench/protocol";
import type { WorkspaceStore } from "#src/api/state/workspace.js";
import type { TerminalState } from "#src/api/state/terminals.js";
import type { Tmux } from "#src/api/tmux.js";

export function registerUpdateSessions(
  app: Hono,
  {
    pulls,
    workspace,
    terminalState,
    tmux,
    workspaceDir,
  }: {
    pulls: PullCache;
    workspace: WorkspaceStore;
    terminalState: TerminalState;
    tmux: Tmux;
    workspaceDir: string;
  },
) {
  const root = realpathSync(workspaceDir);
  app.get("/api/sessions/directories", async (c) =>
    c.json(await choices(root, workspace.get(), c.req.query("q") ?? "")),
  );
  app.get("/api/sessions/branches", async (c) => {
    const id = c.req.query("id");
    const paths = workspace
      .get()
      .sessions.filter((s) => !id || s.id === id)
      .map((s) => canonical(root, s.directory))
      .filter((path): path is string => !!path);
    return c.json(await branches(paths));
  });
  app.post("/api/sessions", bodyLimit({ maxSize: 4096 }), async (c) => {
    let body;
    try {
      body = await c.req.json();
    } catch {
      return c.text("Invalid request", 400);
    }
    if (terminalState.deletingSession)
      return c.text("Session deletion in progress", 409);
    const state = workspace.get();
    if (
      !body ||
      (body.action !== "link" &&
        body.action !== "unlink" &&
        body.revision !== state.revision)
    )
      return c.text(
        "Workspace changed in another client. Reload to continue.",
        409,
      );
    const empty = { root: null, activeId: null, zoomedId: null };
    const remember = (directory: string) =>
      [
        directory,
        ...(state.recentDirectories ?? []).filter((path) => path !== directory),
      ].slice(0, 10);
    if (body.action === "create") {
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
          s.directory === directory ||
          canonical(root, s.directory) === directory,
      );
      if (existing)
        return c.json(
          workspace.update({
            ...state,
            selectedSessionId: existing.id,
            layout: existing.layout,
            recentDirectories: remember(directory),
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
      const layout = {
        root: { type: "terminal" as const, id: terminal.id },
        activeId: terminal.id,
        zoomedId: null,
      };
      return c.json(
        workspace.update({
          ...state,
          selectedSessionId: id,
          recentDirectories: remember(directory),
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
    }
    const session = state.sessions.find((s) => s.id === body.id);
    if (!session) return c.text("Unknown session", 404);
    if (body.action === "link" || body.action === "unlink") {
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
    if (body.action === "select") {
      let layout = session.layout;
      if (body.terminalId !== undefined) {
        const terminals = state.terminals.filter(
          (t) => t.sessionId === session.id,
        );
        const terminal = terminals.find(
          (t) => t.id === body.terminalId && t.started,
        );
        if (!terminal) return c.text("Agent terminal is unavailable", 409);

        const leaves = paneIds(layout.root);
        if (leaves.includes(terminal.id)) {
          layout = {
            ...layout,
            activeId: terminal.id,
            zoomedId: layout.zoomedId ? terminal.id : null,
          };
        } else {
          // Try the active pane first, then other panes if its split is too deep.
          let reopened = null;
          for (const target of new Set([layout.activeId, ...leaves])) {
            reopened = parseLayout(
              {
                root: split(layout.root, target, terminal.id, "x"),
                activeId: terminal.id,
                zoomedId: null,
              },
              terminals,
            );
            if (reopened) break;
          }
          if (!reopened)
            return c.text(
              "Close a pane in this session before reopening the agent terminal",
              409,
            );
          layout = reopened;
        }
      }
      return c.json(
        workspace.update({
          ...state,
          selectedSessionId: session.id,
          recentDirectories: remember(session.directory),
          layout,
        }),
      );
    }
    if (body.action === "rename") {
      if (
        typeof body.name !== "string" ||
        !body.name.trim() ||
        body.name.trim().length > 80
      )
        return c.text("Name must contain 1–80 characters", 400);
      return c.json(
        workspace.update({
          ...state,
          sessions: state.sessions.map((s) =>
            s.id === session.id ? { ...s, name: body.name.trim() } : s,
          ),
        }),
      );
    }
    if (body.action !== "delete") return c.text("Unknown action", 400);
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
        recentDirectories: remember(session.directory),
        terminals: current.terminals.filter((t) => t.sessionId !== session.id),
        selectedSessionId: selected?.id ?? null,
        layout: selected?.layout ?? empty,
      }),
    );
  });
}
