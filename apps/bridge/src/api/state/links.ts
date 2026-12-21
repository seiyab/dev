import { createServer } from "node:net";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, rmSync, rmdirSync } from "node:fs";
import { resolve } from "node:path";
import { pullUrl, validId, type WorkSession } from "@workbench/protocol";
import type { WorkspaceStore } from "./workspace.js";
import { brokerClient } from "../../../../git-broker/src/client.js";

export function updateLinks(
  workspace: WorkspaceStore,
  session: WorkSession,
  url: string,
  add: boolean,
) {
  const state = workspace.get();
  const pulls = add
    ? [...session.pulls, url]
    : session.pulls.filter((p) => p !== url);
  const suppressedPulls = (session.suppressedPulls ?? []).filter(
    (p) => p !== url,
  );
  if (!add) suppressedPulls.push(url);
  return workspace.update(
    {
      ...state,
      sessions: state.sessions.map((s) =>
        s.id === session.id
          ? { ...s, pulls, suppressedPulls, linkRevision: s.linkRevision + 1 }
          : s,
      ),
    },
    false,
  );
}

export interface LinkServer {
  readonly path: string;
  close(): void;
}

// A terminal ID attributes a command within the box. Same-user processes can
// supply another ID, so always validate the PR through this box's broker.
export function startLinkServer(
  stateDir: string,
  workspace: WorkspaceStore,
  live: (id: string) => Promise<boolean>,
): LinkServer {
  const key = createHash("sha256")
    .update(resolve(stateDir))
    .digest("hex")
    .slice(0, 24);
  const dir = "/tmp/workbench-links-" + key;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid?.() ||
    stat.mode & 0o077
  )
    throw new Error("Unsafe link socket directory");
  const path = dir + "/pr.sock";
  rmSync(path, { force: true });
  let closed = false;
  let nextWindow = 0;
  let requests = 0;
  function owner(id: string) {
    const state = workspace.get();
    const terminal = state.terminals.find((t) => t.id === id && t.started);
    return terminal && state.sessions.find((s) => s.id === terminal.sessionId);
  }
  async function link(line: string) {
    const { terminalId, url } = JSON.parse(line);
    const item = pullUrl(url);
    if (!item || !validId(terminalId)) return false;
    const initial = owner(terminalId);
    if (!initial) return false;
    if (
      initial.pulls.includes(item.url) ||
      initial.suppressedPulls?.includes(item.url)
    )
      return true;
    if (initial.pulls.length >= 32 || !(await live(terminalId))) return false;
    const result = await brokerClient(item.repo)(
      "/pulls/" + item.number + "/submitted",
    );
    if (result?.submitted !== true || !(await live(terminalId))) return false;
    const current = owner(terminalId);
    if (closed || !current || current.id !== initial.id) return false;
    if (
      current.pulls.includes(item.url) ||
      current.suppressedPulls?.includes(item.url)
    )
      return true;
    if (current.pulls.length >= 32) return false;
    updateLinks(workspace, current, item.url, true);

    return true;
  }
  const server = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
    if (Date.now() >= nextWindow) {
      requests = 0;
      nextWindow = Date.now() + 60000;
    }
    if (++requests > 60) {
      socket.destroy();
      return;
    }
    let input = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      input += chunk;
      if (input.length > 1024) {
        socket.destroy();
        return;
      }
      if (!input.includes("\n")) return;
      socket.pause();
      void link(input).then(
        (ok) => socket.end(ok ? "ok" : "failed"),
        () => socket.end("failed"),
      );
    });
  });
  server.maxConnections = 8;
  server.on("error", () => console.warn("PR auto-link socket unavailable"));
  server.listen(path);
  return {
    path,
    close() {
      closed = true;
      server.close(() => {
        try {
          rmdirSync(dir);
        } catch {
          /* socket directory may be reused */
        }
      });
    },
  };
}
