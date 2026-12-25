import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { pullUrl } from "@workbench/protocol";
import { updateLinks } from "#src/api/state/links.js";
import type { PullCache } from "#src/api/state/pulls.js";
import type { TerminalState } from "#src/api/state/terminals.js";
import type { WorkspaceStore } from "#src/api/state/workspace.js";

export function registerSessionPulls(
  app: Hono,
  {
    workspace,
    terminalState,
    pulls,
  }: {
    workspace: WorkspaceStore;
    terminalState: TerminalState;
    pulls: PullCache;
  },
) {
  function validate(c: Context, body: unknown, url: unknown) {
    if (!body || typeof body !== "object" || !("linkRevision" in body))
      return c.text("Invalid request", 400);
    if (terminalState.deletingSession)
      return c.text("Session deletion in progress", 409);
    const session = workspace
      .get()
      .sessions.find((s) => s.id === c.req.param("id"));
    if (!session) return c.text("Unknown session", 404);
    const item = pullUrl(url);
    if (!item) return c.text("Enter a GitHub pull request URL", 400);
    if (body.linkRevision !== session.linkRevision)
      return c.text("Links changed. Reload to continue.", 409);
    return { session, url: item.url };
  }

  app.post(
    "/api/sessions/:id/pulls",
    bodyLimit({ maxSize: 4096 }),
    async (c) => {
      const body = await c.req.json().catch(() => null);
      const result = validate(c, body, body?.url);
      if (result instanceof Response) return result;
      const { session, url } = result;
      if (session.pulls.includes(url)) return c.json(workspace.get());
      if (session.pulls.length >= 32)
        return c.text("Session already has 32 pull requests", 400);
      const summary = await pulls.refresh(url);
      if (!summary)
        return c.text(
          "PR unavailable. Check the URL and repository grant.",
          400,
        );
      // Another client or the broker may have changed the links during refresh.
      const current = workspace.get().sessions.find((s) => s.id === session.id);
      if (
        !current ||
        current.linkRevision !== session.linkRevision ||
        terminalState.deletingSession
      )
        return c.text("Links changed. Retry linking.", 409);
      const updated = updateLinks(workspace, current, url, true);
      pulls.remember(url, summary);
      return c.json(updated);
    },
  );

  app.delete(
    "/api/sessions/:id/pulls/:owner/:repo/:number",
    bodyLimit({ maxSize: 4096 }),
    async (c) => {
      const { owner, repo, number } = c.req.param();
      const body = await c.req.json().catch(() => null);
      const result = validate(
        c,
        body,
        `https://github.com/${owner}/${repo}/pull/${number}`,
      );
      if (result instanceof Response) return result;
      const { session, url } = result;
      if (!session.pulls.includes(url)) return c.json(workspace.get());
      return c.json(updateLinks(workspace, session, url, false));
    },
  );
}
