import type { Hono } from "hono";
import type { AgentMonitor } from "../../state/agents.js";

export function registerAgents(app: Hono, agents: AgentMonitor) {
  app.get("/api/agents", async (c) => c.json(await agents.get()));
}
