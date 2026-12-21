import type { Hono } from "hono";
import type { Forwards } from "../../state/forwards.js";

export function registerResources(app: Hono, forwards: Forwards) {
  app.get("/api/resources", async (c) => {
    const listeners = await forwards.list();
    if (!listeners) return c.text("Listener discovery unavailable", 503);
    return c.json({ listeners });
  });
}
