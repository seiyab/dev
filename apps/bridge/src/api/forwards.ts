import { randomBytes } from "node:crypto";
import {
  createServer,
  request,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { Duplex } from "node:stream";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ServiceListener, TerminalResource } from "@workbench/protocol";
import { discover } from "./state/listeners.js";

interface Forward {
  id: string;
  listener: ServiceListener;
  host: string;
  streams: Set<Duplex>;
}

function proxy(
  f: Forward,
  req: IncomingMessage,
  res: ServerResponse | undefined,
  head?: Buffer,
) {
  const client = req.socket;
  const upgrade = !res;
  const headers = { ...req.headers };
  delete headers.cookie;
  delete headers["proxy-authorization"];
  delete headers["proxy-connection"];
  headers.connection = upgrade ? "Upgrade" : "close";
  if (!upgrade) delete headers.upgrade;
  const target = request({
    host: f.listener.address.includes(":") ? "::1" : "127.0.0.1",
    port: f.listener.port,
    method: req.method,
    path: req.url,
    headers,
    agent: false,
  });
  f.streams.add(client);
  client.once("close", () => {
    f.streams.delete(client);
    target.destroy();
  });
  function fail() {
    if (res && !res.headersSent) res.writeHead(502).end("Service unavailable");
    else client.destroy();
  }
  target.on("error", fail);
  target.on("response", (response) => {
    if (!res) {
      response.destroy();
      fail();
      return;
    }
    const outgoing = { ...response.headers };
    delete outgoing["set-cookie"];
    delete outgoing["set-cookie2"];
    outgoing.connection = "close";
    outgoing["referrer-policy"] = "no-referrer";
    res.writeHead(response.statusCode ?? 502, outgoing);
    response.on("error", () => client.destroy()).pipe(res);
  });
  target.on("upgrade", (response, upstream, extra) => {
    upstream.on("error", () => client.destroy());
    if (!upgrade || response.statusCode !== 101) {
      upstream.destroy();
      fail();
      return;
    }
    const lines = [
      "HTTP/1.1 101 Switching Protocols",
      "Connection: Upgrade",
      "Upgrade: websocket",
    ];
    for (const key of [
      "sec-websocket-accept",
      "sec-websocket-protocol",
      "sec-websocket-extensions",
    ]) {
      if (response.headers[key]) lines.push(key + ": " + response.headers[key]);
    }
    client.write(lines.join("\r\n") + "\r\n\r\n");
    if (extra.length) client.write(extra);
    if (head?.length) upstream.write(head);
    client.once("close", () => upstream.destroy());
    upstream.once("close", () => client.destroy());
    client.pipe(upstream).pipe(client);
  });
  req.on("error", () => target.destroy()).pipe(target);
}

export function registerForwards(
  app: Hono,
  socket: string,
  terminals: () => TerminalResource[],
  hostname: string,
  port?: number,
) {
  const active = new Map<string, Forward>();
  function stop(id: string) {
    const f = active.get(id);
    active.delete(id);
    for (const stream of f?.streams ?? []) stream.destroy();
  }
  let unavailable = false;
  let pending: Promise<ServiceListener[]> | undefined;
  function refresh() {
    return (pending ??= discover(socket, terminals())
      .then((rows) => {
        unavailable = false;
        const current = terminals();
        return rows.filter((row) =>
          current.some(
            (t) =>
              t.id === row.terminalId &&
              t.sessionId === row.sessionId &&
              t.started,
          ),
        );
      })
      .catch(() => {
        unavailable = true;
        return [] as ServiceListener[];
      })
      .then((rows) => {
        for (const id of active.keys())
          if (!rows.some((row) => row.id === id && row.canForward)) stop(id);
        return rows;
      })
      .finally(() => {
        pending = undefined;
      }));
  }
  const timer = setInterval(() => {
    if (active.size) void refresh();
  }, 3000);
  timer.unref();
  const describe = (f: Forward) => ({
    id: f.id,
    url: "http://" + f.host,
  });
  app.get("/api/resources", async (c) => {
    const listeners = (await refresh()).map((row) => {
      const f = active.get(row.id);
      return {
        ...row,
        canForward: !!port && row.canForward,
        forward: f && describe(f),
      };
    });
    if (unavailable) return c.text("Listener discovery unavailable", 503);
    return c.json({ listeners });
  });
  app.post(
    "/api/sessions/:id/forwards",
    bodyLimit({ maxSize: 1024 }),
    async (c) => {
      const body = await c.req.json().catch(() => null);
      if (!port) return c.text("Forwarding disabled", 503);
      if (body?.mode !== "http" || typeof body.listenerId !== "string")
        return c.text("Expected HTTP listener", 400);
      const listener = (await refresh()).find(
        (row) =>
          row.sessionId === c.req.param("id") &&
          row.id === body.listenerId &&
          row.canForward,
      );
      if (!listener) return c.text("Listener unavailable", 409);
      let f = active.get(listener.id);
      if (!f) {
        f = {
          id: randomBytes(16).toString("hex"),
          listener,
          host: randomBytes(16).toString("hex") + ".localhost:" + port,
          streams: new Set(),
        };
        active.set(listener.id, f);
      }
      return c.json(describe(f));
    },
  );
  app.delete("/api/sessions/:id/forwards/:forwardId", (c) => {
    const id = c.req.param("forwardId");
    const forward = [...active.values()].find((f) => f.id === id);
    if (!forward || forward.listener.sessionId !== c.req.param("id"))
      return c.text("Forward not found", 404);
    stop(forward.listener.id);
    return c.json({ ok: true });
  });
  async function serve(
    req: IncomingMessage,
    res?: ServerResponse,
    head?: Buffer,
  ) {
    const reject = () =>
      res ? res.writeHead(403).end() : req.socket.destroy();
    const f = [...active.values()].find((x) => x.host === req.headers.host);
    if (!f || !req.url?.startsWith("/") || req.url.startsWith("//"))
      return reject();
    const origin = req.headers.origin;
    if (origin && origin !== "http://" + f.host) return reject();
    if (!res && (req.headers.upgrade?.toLowerCase() !== "websocket" || !origin))
      return reject();
    if (
      req.headers["sec-fetch-site"] === "cross-site" &&
      req.headers["sec-fetch-mode"] !== "navigate"
    )
      return reject();
    await refresh();
    if (active.get(f.listener.id) !== f || req.socket.destroyed)
      return reject();
    proxy(f, req, res, head);
  }
  const gateway = createServer((req, res) => {
    void serve(req, res).catch(() => req.socket.destroy());
  });
  gateway.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    void serve(req, undefined, head).catch(() => req.socket.destroy());
  });
  if (port) gateway.listen(port, hostname);
  return () => {
    clearInterval(timer);
    for (const id of active.keys()) stop(id);
    gateway.close();
    gateway.closeAllConnections();
  };
}
