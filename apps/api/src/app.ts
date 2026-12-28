import Fastify, { type FastifyError } from "fastify";
import { z } from "zod";
import { requireUser } from "./auth.ts";
import type { Sql } from "./db.ts";
import { authRoutes } from "./routes/auth.ts";
import { friendRoutes } from "./routes/friends.ts";
import { interactionRoutes } from "./routes/interactions.ts";

export function buildApp({ sql, devAuth = false, logger = false }: { sql: Sql; devAuth?: boolean; logger?: boolean }) {
  // Request logging is off because invite tokens appear in URLs.
  const app = Fastify({ logger, disableRequestLogging: true });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof z.ZodError) return reply.status(400).send({ error: z.prettifyError(error) });
    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    return reply.status(status).send({ error: status >= 500 ? "Internal error" : error.message });
  });

  app.get("/health", async () => {
    await sql`SELECT 1`;
    return { ok: true };
  });

  if (devAuth) app.register(authRoutes(sql));

  app.register(async (authed) => {
    authed.addHook("preHandler", requireUser(sql));
    authed.register(friendRoutes(sql));
    authed.register(interactionRoutes(sql));
  });

  return app;
}
