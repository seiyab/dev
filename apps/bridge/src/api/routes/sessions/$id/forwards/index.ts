import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Forwards } from "../../../../state/forwards.js";

export function registerForwards(app: Hono, forwards: Forwards) {
  app.post(
    "/api/sessions/:id/forwards",
    bodyLimit({ maxSize: 1024 }),
    async (c) => {
      if (!forwards.enabled) return c.text("Forwarding disabled", 503);
      const body = await c.req.json().catch(() => null);
      if (body?.mode !== "http" || typeof body.listenerId !== "string")
        return c.text("Expected HTTP listener", 400);
      const forward = await forwards.open(c.req.param("id"), body.listenerId);
      if (!forward) return c.text("Listener unavailable", 409);
      return c.json(forward);
    },
  );
  app.delete("/api/sessions/:id/forwards/:forwardId", (c) => {
    if (!forwards.remove(c.req.param("id"), c.req.param("forwardId")))
      return c.text("Forward not found", 404);
    return c.json({ ok: true });
  });
}
