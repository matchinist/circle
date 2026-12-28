import fastifyStatic from "@fastify/static";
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
  webDir?: string;
  demoPassword?: string;
  logger?: boolean;
}

export function buildApp({ sql, mailer, appUrl, authRateLimit = 10, trustProxy = false, webDir, demoPassword, logger = false }: Options) {
  // Request logging is off because invite tokens appear in URLs.
  const app = Fastify({ logger, trustProxy, disableRequestLogging: true });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof z.ZodError) return reply.status(400).send({ error: z.prettifyError(error) });
    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    return reply.status(status).send({ error: status >= 500 ? "Internal error" : error.message });
  });

  app.addHook("onSend", async (_request, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header(
      "content-security-policy",
      "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    );
  });

  app.register(
    async (api) => {
      api.get("/health", async () => {
        await sql`SELECT 1`;
        return { ok: true };
      });

      api.register(authRoutes({ sql, mailer, appUrl, rateLimitMax: authRateLimit, demoPassword }));

      api.register(async (authed) => {
        authed.addHook("preHandler", requireUser(sql));
        authed.post("/auth/sign-out", async (request, reply) => {
          const token = request.headers.authorization!.slice("Bearer ".length);
          await sql`DELETE FROM sessions WHERE token_hash = ${hashToken(token)}`;
          return reply.status(204).send();
        });
        authed.register(friendRoutes(sql));
        authed.register(interactionRoutes(sql));
      });
    },
    { prefix: "/api" },
  );

  if (webDir) {
    app.register(fastifyStatic, { root: webDir });
    // Page addresses such as /signin and /invite/… all load the web app.
    app.setNotFoundHandler((request, reply) =>
      request.method === "GET" && !request.url.startsWith("/api/")
        ? reply.sendFile("index.html")
        : reply.status(404).send({ error: "Not found" }),
    );
  }

  return app;
}
