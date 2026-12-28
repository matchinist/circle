import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { createSession } from "../auth.ts";
import type { Sql } from "../db.ts";

const Body = z.object({
  handle: z.string().regex(/^[a-z0-9_]{3,30}$/),
  displayName: z.string().trim().min(1).max(60).optional(),
});

/** Placeholder sign-in for local development. Replace with a real provider before launch. */
export const authRoutes = (sql: Sql): FastifyPluginAsync => async (app) => {
  app.post("/auth/dev-login", async (request) => {
    const { handle, displayName } = Body.parse(request.body);
    const [user] = await sql`
      INSERT INTO users (handle, display_name) VALUES (${handle}, ${displayName ?? handle})
      ON CONFLICT (handle) DO UPDATE SET handle = EXCLUDED.handle
      RETURNING id, handle, display_name AS "displayName"`;
    return { user, token: await createSession(sql, user!.id) };
  });
};
