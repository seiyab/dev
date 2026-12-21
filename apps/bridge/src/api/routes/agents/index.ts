import type { Hono } from "hono";
import type { monitorAgents } from "../../state/agents.js";

export function registerAgents(
  app: Hono,
  agents: ReturnType<typeof monitorAgents>,
) {
  app.get("/api/agents", async (c) => c.json(await agents.get()));
}
