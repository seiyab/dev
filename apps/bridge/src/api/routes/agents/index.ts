import type { Hono } from "hono";
import type { AgentMonitor } from "#src/api/state/agents.js";

export function registerAgents(app: Hono, agents: AgentMonitor) {
  app.get("/api/agents", async (c) => c.json(await agents.get()));
}
