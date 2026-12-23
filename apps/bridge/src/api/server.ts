import { registerSessionPulls } from "#src/api/routes/sessions/$id/pulls/index.js";
import { registerDeleteSession } from "#src/api/routes/sessions/$id.js";
import { registerSelectSession } from "#src/api/routes/sessions/$id.select.js";
import { registerWorkspaceDirectories } from "#src/api/routes/workspace/directories.js";
import { registerSessionBranches } from "#src/api/routes/sessions/branches.js";
import { startLinkServer } from "#src/api/state/links.js";
import { createForwards } from "#src/api/state/forwards.js";
import { pullCache } from "#src/api/state/pulls.js";
import { registerAgents } from "#src/api/routes/agents/index.js";
import { registerResources } from "#src/api/routes/resources/index.js";
import { registerPulls } from "#src/api/routes/resources/pulls.js";
import { registerForwards } from "#src/api/routes/sessions/$id/forwards/index.js";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { matchedRoutes } from "hono/route";
import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import { WebSocketServer } from "ws";
import { MAX_MESSAGE_BYTES } from "@workbench/protocol";
import { createAuthState } from "#src/api/state/auth.js";
import { workspaceStore } from "#src/api/state/workspace.js";
import { monitorAgents } from "#src/api/state/agents.js";
import { createTerminalState } from "#src/api/state/terminals.js";
import { createTmux } from "./tmux.js";
import { registerLogin } from "#src/api/routes/auth/login.js";
import { registerAuthSession } from "#src/api/routes/auth/session.js";
import { registerGetWorkspace } from "#src/api/routes/workspace/index.js";
import { registerCreateSession } from "#src/api/routes/sessions/index.js";
import { registerUpdateLayout } from "#src/api/routes/layout/index.js";
import { registerCreateTerminal } from "#src/api/routes/terminals/index.js";
import { registerTerminal } from "#src/api/routes/terminals/$id.js";
import { registerRecreateTerminal } from "#src/api/routes/terminals/$id.recreate.js";
import {
  registerTerminalWebSocket,
  terminalConnectPath,
} from "#src/api/routes/terminals/$id.connect.js";

function isTerminalConnection(c: Context) {
  return matchedRoutes(c).some((route) => route.path === terminalConnectPath);
}

export interface BridgeConfig {
  hostname: string;
  port: number;
  forwardPort?: number;
  origin: string;
  stateDir: string;
  workspaceDir: string;
  webRoot?: string;
  shell: string;
  tmuxSocket: string;
}

export interface Bridge {
  readonly server: ServerType;
  close(): Promise<void>;
}

export function startBridge(config: BridgeConfig): Bridge {
  const allowed = new URL(config.origin);
  if (allowed.origin !== config.origin)
    throw new Error("Origin must contain only scheme, host and port");
  mkdirSync(config.stateDir, { recursive: true, mode: 0o700 });
  mkdirSync(config.workspaceDir, { recursive: true });
  const keyFile = resolve(config.stateDir, "access-key");
  let accessKey: string;
  try {
    accessKey = readFileSync(keyFile, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    accessKey = randomBytes(32).toString("hex");
    writeFileSync(keyFile, accessKey + "\n", { mode: 0o600, flag: "wx" });
  }
  if (accessKey.length < 32)
    throw new Error("Access key must have at least 32 characters");
  const tmuxConfig = resolve(config.stateDir, "tmux.conf");
  writeFileSync(
    tmuxConfig,
    "set -g status off\nset -g prefix None\nset -g default-terminal xterm-256color\nset -s escape-time 10\n",
    { mode: 0o600 },
  );
  const authState = createAuthState(accessKey);
  const workspaceRoot = realpathSync(config.workspaceDir);
  const workspace = workspaceStore(config.stateDir, workspaceRoot);
  const terminalState = createTerminalState();
  const tmux = createTmux(config.tmuxSocket);
  const agents = monitorAgents(tmux.socket, () => workspace.get().terminals);
  const pulls = pullCache(() => workspace.get().sessions);
  const forwards = createForwards(
    tmux.socket,
    () => workspace.get().terminals,
    config.hostname,
    config.forwardPort,
  );
  const links = startLinkServer(
    config.stateDir,
    workspace,
    async (id) =>
      (await tmux.running(id)) &&
      !terminalState.deleting.has(id) &&
      !terminalState.deletingSession,
  );
  const app = new Hono();

  app.use("*", async (c, next) => {
    if (c.req.header("host") !== allowed.host)
      return c.text("Unexpected host", 403);
    await next();
    if (!isTerminalConnection(c)) {
      c.header("X-Content-Type-Options", "nosniff");
      c.header("Referrer-Policy", "no-referrer");
      c.header("Cache-Control", "no-store");
      c.header(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      );
    }
  });
  app.use("/api/*", async (c, next) => {
    if (c.req.method !== "GET" || isTerminalConnection(c)) {
      if (c.req.header("origin") !== config.origin)
        return c.text("Unexpected origin", 403);
    }
    if (c.req.path !== "/api/auth/login") {
      const session = getCookie(c, "workbench");
      const expires = session && authState.sessions.get(session);
      if (!expires || expires <= Date.now())
        return c.text("Authentication required", 401);
    }
    if (terminalState.deletingSession && c.req.method !== "GET")
      return c.text("Session deletion in progress", 409);
    await next();
  });

  registerLogin(app, {
    authState,
    secureCookie: allowed.protocol === "https:",
  });
  registerAuthSession(app);
  registerGetWorkspace(app, { workspace });
  registerAgents(app, agents);
  registerResources(app, forwards);
  registerPulls(app, workspace, pulls);
  registerForwards(app, forwards);
  registerWorkspaceDirectories(app, workspace, workspaceRoot);
  registerSessionBranches(app, workspace, workspaceRoot);
  registerSessionPulls(app, { workspace, terminalState, pulls });
  registerCreateSession(app, {
    workspace,
    terminalState,
    root: workspaceRoot,
  });
  registerSelectSession(app, { workspace, terminalState });
  registerDeleteSession(app, { workspace, terminalState, tmux });
  registerUpdateLayout(app, { workspace, terminalState });
  registerCreateTerminal(app, { workspace, terminalState });
  registerTerminal(app, { workspace, terminalState, tmux });
  registerRecreateTerminal(app, { workspace, terminalState, tmux });
  registerTerminalWebSocket(app, {
    workspace,
    terminalState,
    authState,
    tmux,
    tmuxConfig,
    linkSocket: links.path,
    workspaceDir: config.workspaceDir,
    shell: config.shell,
  });

  if (config.webRoot) app.use("/*", serveStatic({ root: config.webRoot }));
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
    perMessageDeflate: false,
  });
  const server = serve({
    fetch: app.fetch,
    hostname: config.hostname,
    port: config.port,
    websocket: { server: wss },
  });
  return {
    server,
    close: async () => {
      links.close();
      agents.close();
      forwards.close();
      for (const detach of terminalState.controllers.values()) detach();
      for (const client of wss.clients) client.terminate();
      await new Promise<void>((resolveClose) =>
        server.close(() => resolveClose()),
      );
      wss.close();
    },
  };
}
