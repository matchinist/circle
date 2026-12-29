import rateLimit from "@fastify/rate-limit";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { createSession, hashToken, newToken } from "../auth.ts";
import type { Sql } from "../db.ts";
import { DEMO_EMAIL, DEMO_USERNAME, passwordMatches } from "../demo.ts";
import { HttpError } from "../errors.ts";
import type { Mailer } from "../mailer.ts";
import { hashPassword, verifyPassword } from "../password.ts";

const LINK_MINUTES = 15;
const MAX_LIVE_LINKS = 3;
const MAX_LIVE_LINKS_TOTAL = 200;

const RequestBody = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  invite: z.string().regex(/^[\w-]{1,100}$/).optional(),
});
const TokenBody = z.object({
  token: z.string().max(100),
  displayName: z.string().trim().min(1).max(60).optional(),
});

const expired = () => new HttpError(404, "This sign-in link has expired or was already used");

export interface AuthOptions {
  sql: Sql;
  mailer: Mailer;
  appUrl: string;
  /** Requests per minute from one address to each sign-in route. */
  rateLimitMax: number;
  /** Enables signing in to the demo account. */
  demoPassword?: string;
}

export const authRoutes = ({ sql, mailer, appUrl, rateLimitMax, demoPassword }: AuthOptions): FastifyPluginAsync => async (app) => {
  await app.register(rateLimit, { max: rateLimitMax, timeWindow: "1 minute" });

  // Checked for unknown usernames too, so response time does not reveal which ones exist.
  const noSuchUser = await hashPassword(newToken());

  app.post("/auth/password", async (request) => {
    const { username, password } = z
      .object({ username: z.string().max(100), password: z.string().max(200) })
      .parse(request.body);
    const [user] = await sql`
      SELECT id, password_hash FROM users WHERE username = ${username.trim().toLowerCase()}`;
    const ok = await verifyPassword(password, user?.password_hash ?? noSuchUser);
    if (!user || !ok) throw new HttpError(403, "Wrong username or password");
    return { token: await createSession(sql, user.id) };
  });

  app.post("/auth/demo", async (request) => {
    const { username, password } = z
      .object({ username: z.string().max(100), password: z.string().max(200) })
      .parse(request.body);
    if (!demoPassword) throw new HttpError(404, "Not found");
    const ok = passwordMatches(password, demoPassword) && username.trim().toLowerCase() === DEMO_USERNAME;
    const [user] = ok ? await sql`SELECT id FROM users WHERE email = ${DEMO_EMAIL}` : [];
    if (!user) throw new HttpError(403, "Wrong username or password");
    return { token: await createSession(sql, user.id) };
  });

  // Answers the same way for new and existing addresses, so it does not reveal who has an account.
  app.post("/auth/email", async (request, reply) => {
    const { email, invite } = RequestBody.parse(request.body);
    const token = newToken();
    const tokenHash = hashToken(token);

    const issued = await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${email}))`;
      await tx`DELETE FROM login_tokens WHERE expires_at <= now()`;
      const [live] = await tx`SELECT count(*)::int AS n FROM login_tokens WHERE email = ${email}`;
      if (live!.n >= MAX_LIVE_LINKS) return false;
      const [total] = await tx`SELECT count(*)::int AS n FROM login_tokens`;
      if (total!.n >= MAX_LIVE_LINKS_TOTAL) throw new HttpError(429, "Too many sign-ins right now. Try again soon.");
      await tx`INSERT INTO login_tokens (token_hash, email, expires_at)
               VALUES (${tokenHash}, ${email}, now() + make_interval(mins => ${LINK_MINUTES}))`;
      return true;
    });

    if (issued) {
      // The token goes after "#", which browsers never send to a web server or its logs.
      const link = new URL(`/signin#${token}${invite ? `.${invite}` : ""}`, appUrl).href;
      try {
        await mailer({
          to: email,
          subject: "Your Circle sign-in link",
          text: `Sign in to Circle:\n\n${link}\n\nThe link works once and expires in ${LINK_MINUTES} minutes. If you did not ask for it, ignore this email.`,
        });
      } catch (error) {
        await sql`DELETE FROM login_tokens WHERE token_hash = ${tokenHash}`;
        throw error;
      }
    }
    return reply.status(202).send({ ok: true });
  });

  // Lets the web app show whose link this is before using it up. Email scanners that open links change nothing.
  app.post("/auth/email/check", async (request) => {
    const { token } = TokenBody.parse(request.body);
    const [row] = await sql`
      SELECT t.email, u.id IS NULL AS "isNew"
      FROM login_tokens t LEFT JOIN users u ON u.email = t.email
      WHERE t.token_hash = ${hashToken(token)} AND t.expires_at > now()`;
    if (!row) throw expired();
    return row;
  });

  app.post("/auth/email/verify", async (request) => {
    const { token, displayName } = TokenBody.parse(request.body);
    return sql.begin(async (tx) => {
      const [used] = await tx`
        DELETE FROM login_tokens WHERE token_hash = ${hashToken(token)} AND expires_at > now() RETURNING email`;
      if (!used) throw expired();
      let [user] = await tx`SELECT id FROM users WHERE email = ${used.email}`;
      if (!user) {
        // Throwing rolls back the delete, so the link still works once a name is given.
        if (!displayName) throw new HttpError(400, "Choose a name");
        [user] = await tx`
          INSERT INTO users (email, display_name) VALUES (${used.email}, ${displayName})
          ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
          RETURNING id`;
      }
      return { token: await createSession(tx as unknown as Sql, user!.id) };
    });
  });
};
