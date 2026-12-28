import Fastify, { type FastifyError } from "fastify";
import { z } from "zod";
import { hashToken, requireUser } from "./auth.ts";
import type { Sql } from "./db.ts";
import type { Mailer } from "./mailer.ts";
import { authRoutes } from "./routes/auth.ts";
import { friendRoutes } from "./routes/friends.ts";
import { interactionRoutes } from "./routes/interactions.ts";

interface Options {
  sql: Sql;
  mailer: Mailer;
  appUrl: string;
  authRateLimit?: number;
  trustProxy?: boolean;
  logger?: boolean;
}

export function buildApp({ sql, mailer, appUrl, authRateLimit = 10, trustProxy = false, logger = false }: Options) {
  // Request logging is off because invite tokens appear in URLs.
  const app = Fastify({ logger, trustProxy, disableRequestLogging: true });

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

  app.register(authRoutes({ sql, mailer, appUrl, rateLimitMax: authRateLimit }));

  app.register(async (authed) => {
    authed.addHook("preHandler", requireUser(sql));
    authed.post("/auth/sign-out", async (request, reply) => {
      const token = request.headers.authorization!.slice("Bearer ".length);
      await sql`DELETE FROM sessions WHERE token_hash = ${hashToken(token)}`;
      return reply.status(204).send();
    });
    authed.register(friendRoutes(sql));
    authed.register(interactionRoutes(sql));
  });

  return app;
}
