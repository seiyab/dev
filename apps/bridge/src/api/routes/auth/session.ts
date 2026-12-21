import type { Hono } from "hono";
import { PROTOCOL_VERSION } from "@workbench/protocol";

export function registerAuthSession(app: Hono) {
  app.get("/api/auth/session", (c) => c.json({ version: PROTOCOL_VERSION }));
}
