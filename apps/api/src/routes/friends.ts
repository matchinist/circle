import { MAX_FRIENDS } from "@circle/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { hashToken, newToken } from "../auth.ts";
import type { Sql } from "../db.ts";
import { HttpError } from "../errors.ts";

export const friendRoutes = (sql: Sql): FastifyPluginAsync => async (app) => {
  app.get("/me", async (request) => {
    const [user] = await sql`SELECT id, display_name AS "displayName" FROM users WHERE id = ${request.userId}`;
    return user;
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

  app.post("/invites", async (request, reply) => {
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
      SELECT u.display_name AS "inviterName" FROM invites i JOIN users u ON u.id = i.inviter_id
      WHERE i.token_hash = ${hashToken(token)} AND i.accepted_at IS NULL AND i.expires_at > now()
        AND i.inviter_id <> ${request.userId}`;
    if (!invite) throw new HttpError(404, "Invite is invalid, expired or already used");
    return invite;
  });

  app.post("/invites/:token/accept", async (request) => {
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
      if ((error as { constraint_name?: string }).constraint_name === "friend_limit") {
        throw new HttpError(409, `One of you already has ${MAX_FRIENDS} friends`);
      }
      throw error;
    }
  });
};
