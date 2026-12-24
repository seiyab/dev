import { Hono } from "hono";
import type { Forwards } from "#src/api/state/forwards.js";

export function resourcesRoute(forwards: Forwards) {
  const app = new Hono();
  return app.get("/api/resources", async (c) => {
    const listeners = await forwards.list();
    if (!listeners) return c.text("Listener discovery unavailable", 503);
    return c.json({ listeners });
  });
}
