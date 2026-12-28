import { createHash, randomBytes } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { Sql } from "./db.ts";
import { HttpError } from "./errors.ts";

export const newToken = () => randomBytes(32).toString("base64url");
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createSession(sql: Sql, userId: string) {
  const token = newToken();
  await sql`INSERT INTO sessions (token_hash, user_id, expires_at)
            VALUES (${hashToken(token)}, ${userId}, now() + interval '30 days')`;
  return token;
}

export const requireUser = (sql: Sql) => async (request: FastifyRequest) => {
  const token = request.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const [session] = token
    ? await sql`SELECT user_id FROM sessions WHERE token_hash = ${hashToken(token)} AND expires_at > now()`
    : [];
  if (!session) throw new HttpError(401, "Sign in required");
  request.userId = session.user_id;
};

declare module "fastify" {
  interface FastifyRequest {
    userId: string;
  }
}
