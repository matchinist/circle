import { MAX_FRIENDS } from "@circle/shared";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { z } from "zod";
import { hashToken, newToken } from "../auth.ts";
import type { Sql } from "../db.ts";
import { DEMO_DOMAIN } from "../demo.ts";
import { HttpError } from "../errors.ts";

export const friendRoutes = (sql: Sql): FastifyPluginAsync => async (app) => {
  // The demo password is shared, so its account must not reach real people or be destroyed.
  const notInDemo = async (request: FastifyRequest) => {
    const [demo] = await sql`
      SELECT 1 FROM users WHERE id = ${request.userId} AND email LIKE ${"%" + DEMO_DOMAIN}`;
    if (demo) throw new HttpError(403, "Not available in the demo");
  };

  app.get("/me", async (request) => {
    const [user] = await sql`SELECT id, display_name AS "displayName", COALESCE(email LIKE ${"%" + DEMO_DOMAIN}, false) AS "isDemo"
      FROM users WHERE id = ${request.userId}`;
    const skills = await sql`
      SELECT p.payload->>'skill' AS skill, count(DISTINCT p.author_id)::int AS count
      FROM posts p JOIN post_tags t ON t.post_id = p.id
      WHERE p.type = 'praise' AND t.user_id = ${request.userId}
      GROUP BY 1 ORDER BY 2 DESC, 1`;
    return { ...user, skills };
  });

  app.get("/friends", async (request) => ({
    limit: MAX_FRIENDS,
    friends: await sql`
      SELECT u.id, u.display_name AS "displayName"
      FROM friend_edges f JOIN users u ON u.id = f.friend_id
      WHERE f.user_id = ${request.userId}
      ORDER BY u.display_name, u.id`,
  }));

  app.delete("/friends/:id", async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    await sql`DELETE FROM friendships
              WHERE user_a = LEAST(${id}::uuid, ${request.userId}::uuid)
                AND user_b = GREATEST(${id}::uuid, ${request.userId}::uuid)`;
    return reply.status(204).send();
  });

  app.get("/blocks", async (request) => ({
    blocked: await sql`
      SELECT u.id, u.display_name AS "displayName"
      FROM blocks b JOIN users u ON u.id = b.blocked_id
      WHERE b.blocker_id = ${request.userId}
      ORDER BY u.display_name, u.id`,
  }));

  app.post("/blocks", async (request, reply) => {
    const { userId } = z.object({ userId: z.uuid().toLowerCase() }).parse(request.body);
    if (userId === request.userId) throw new HttpError(400, "You cannot block yourself");
    await sql.begin(async (tx) => {
      // The same locks, in the same order, as the friendship trigger.
      const users = await tx`
        SELECT id FROM users WHERE id IN (${userId}, ${request.userId}) ORDER BY id FOR NO KEY UPDATE`;
      if (users.length !== 2) throw new HttpError(404, "Not found");
      await tx`INSERT INTO blocks (blocker_id, blocked_id) VALUES (${request.userId}, ${userId})
               ON CONFLICT DO NOTHING`;
      await tx`DELETE FROM friendships
               WHERE user_a = LEAST(${userId}::uuid, ${request.userId}::uuid)
                 AND user_b = GREATEST(${userId}::uuid, ${request.userId}::uuid)`;
    });
    return reply.status(204).send();
  });

  app.delete("/blocks/:id", async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    await sql`DELETE FROM blocks WHERE blocker_id = ${request.userId} AND blocked_id = ${id}`;
    return reply.status(204).send();
  });

  // Everything that belongs to the account goes with it, through ON DELETE CASCADE.
  app.delete("/me", { preHandler: notInDemo }, async (request, reply) => {
    await sql.begin(async (tx) => {
      // Sign-in links are keyed by email, not by user.
      await tx`DELETE FROM login_tokens WHERE email = (SELECT email FROM users WHERE id = ${request.userId})`;
      await tx`DELETE FROM users WHERE id = ${request.userId}`;
    });
    return reply.status(204).send();
  });

  app.post("/invites", { preHandler: notInDemo }, async (request, reply) => {
    const token = newToken();
    const [invite] = await sql`
      INSERT INTO invites (token_hash, inviter_id, expires_at)
      VALUES (${hashToken(token)}, ${request.userId}, now() + interval '7 days')
      RETURNING expires_at AS "expiresAt"`;
    return reply.status(201).send({ token, expiresAt: invite!.expiresAt });
  });

  app.get("/invites/:token", async (request) => {
    const { token } = z.object({ token: z.string().max(100) }).parse(request.params);
    const [invite] = await sql`
      SELECT u.id AS "inviterId", u.display_name AS "inviterName" FROM invites i JOIN users u ON u.id = i.inviter_id
      WHERE i.token_hash = ${hashToken(token)} AND i.accepted_at IS NULL AND i.expires_at > now()
        AND i.inviter_id <> ${request.userId}
        AND NOT EXISTS (SELECT 1 FROM blocks b
                        WHERE (b.blocker_id = i.inviter_id AND b.blocked_id = ${request.userId})
                           OR (b.blocker_id = ${request.userId} AND b.blocked_id = i.inviter_id))`;
    if (!invite) throw new HttpError(404, "Invite is invalid, expired or already used");
    return invite;
  });

  app.post("/invites/:token/accept", { preHandler: notInDemo }, async (request) => {
    const { token } = z.object({ token: z.string().max(100) }).parse(request.params);
    try {
      return await sql.begin(async (tx) => {
        // Claiming with one UPDATE makes the invite single-use. A later failure rolls the claim back.
        const [invite] = await tx`
          UPDATE invites SET accepted_by = ${request.userId}, accepted_at = now()
          WHERE token_hash = ${hashToken(token)} AND accepted_at IS NULL
            AND expires_at > now() AND inviter_id <> ${request.userId}
          RETURNING inviter_id`;
        if (!invite) throw new HttpError(404, "Invite is invalid, expired or already used");
        const inserted = await tx`
          INSERT INTO friendships (user_a, user_b)
          VALUES (LEAST(${invite.inviter_id}::uuid, ${request.userId}::uuid),
                  GREATEST(${invite.inviter_id}::uuid, ${request.userId}::uuid))
          ON CONFLICT DO NOTHING
          RETURNING 1`;
        // Throwing keeps the invite usable for someone else. The trigger also runs for existing pairs.
        if (!inserted.length) throw new HttpError(409, "You are already friends");
        return { friendId: invite.inviter_id };
      });
    } catch (error) {
      const { constraint_name } = error as { constraint_name?: string };
      // Same answer as a dead invite, so nobody learns that they were blocked.
      if (constraint_name === "friend_blocked") throw new HttpError(404, "Invite is invalid, expired or already used");
      if (constraint_name === "friend_limit") {
        throw new HttpError(409, `One of you already has ${MAX_FRIENDS} friends`);
      }
      throw error;
    }
  });
};
