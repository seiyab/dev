import { Hono } from "hono";
import type { AgentMonitor } from "#src/api/state/agents.js";

export function agentsRoute(agents: AgentMonitor) {
  const app = new Hono();
  return app.get("/api/agents", async (c) => c.json(await agents.get()));
}
