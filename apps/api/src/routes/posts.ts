import { getDefinition, isPostType, MAX_FRIENDS } from "@circle/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Sql } from "../db.ts";
import { HttpError } from "../errors.ts";
import { postColumns, readableFrom, visibleTo } from "../visibility.ts";

const CreateBody = z.object({
  type: z.string(),
  mentionIds: z.array(z.uuid().toLowerCase()).min(1).max(MAX_FRIENDS),
  payload: z.unknown(),
});
const Id = z.object({ id: z.uuid() });
const FeedQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(200).optional(),
});
const Cursor = z.tuple([z.iso.datetime(), z.uuid()]);

const encodeCursor = (row: { createdAt: Date; id: string }) =>
  Buffer.from(JSON.stringify([row.createdAt.toISOString(), row.id])).toString("base64url");

function decodeCursor(cursor: string) {
  try {
    return Cursor.parse(JSON.parse(Buffer.from(cursor, "base64url").toString()));
  } catch {
    throw new HttpError(400, "Invalid cursor");
  }
}

export const postRoutes = (sql: Sql): FastifyPluginAsync => async (app) => {
  /** The post if this person may see it, with whether they wrote it or are mentioned in it. */
  async function findPost(tx: Sql, postId: string, userId: string) {
    const [post] = await tx`
      SELECT p.type, p.payload, p.author_id,
             EXISTS (SELECT 1 FROM post_tags t WHERE t.post_id = p.id AND t.user_id = ${userId}) AS mentioned
      FROM posts p WHERE p.id = ${postId} AND ${visibleTo(tx, userId)}`;
    if (!post) throw new HttpError(404, "Not found");
    return post;
  }

  app.post("/posts", async (request, reply) => {
    const body = CreateBody.parse(request.body);
    const { type } = body;
    if (!isPostType(type)) throw new HttpError(400, "Unknown type");
    const payload = getDefinition(type).payload.parse(body.payload);
    const mentionIds = [...new Set(body.mentionIds)];
    const me = request.userId;

    const id = await sql.begin(async (tx) => {
      // The row locks stop a friendship being removed while we write.
      const friends = await tx`
        SELECT 1 FROM friendships
        WHERE (user_a = ${me} AND user_b IN ${tx(mentionIds)}) OR (user_b = ${me} AND user_a IN ${tx(mentionIds)})
        FOR SHARE`;
      if (friends.length !== mentionIds.length) throw new HttpError(403, "You can only mention your friends");

      const [post] = await tx`
        INSERT INTO posts (author_id, type, payload) VALUES (${me}, ${type}, ${tx.json(payload as never)})
        RETURNING id`;
      for (const userId of mentionIds) {
        await tx`INSERT INTO post_tags (post_id, user_id) VALUES (${post!.id}, ${userId})`;
        await tx`INSERT INTO notifications (user_id, actor_id, post_id, kind)
                 VALUES (${userId}, ${me}, ${post!.id}, 'mention')`;
      }
      return post!.id as string;
    });
    return reply.status(201).send({ id });
  });

  app.get("/feed", async (request) => {
    const { limit, cursor } = FeedQuery.parse(request.query);
    let after = sql``;
    if (cursor) {
      const [createdAt, id] = decodeCursor(cursor);
      after = sql`AND (p.created_at, p.id) < (${createdAt}::timestamptz, ${id}::uuid)`;
    }
    const rows = await sql`
      SELECT ${postColumns(sql, request.userId)} FROM posts p
      WHERE ${visibleTo(sql, request.userId)} ${after}
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT ${limit + 1}`;
    const items = rows.slice(0, limit);
    const last = rows.length > limit ? items.at(-1) : undefined;
    return { items, nextCursor: last ? encodeCursor(last as unknown as { createdAt: Date; id: string }) : null };
  });

  app.get("/posts/:id", async (request) => {
    const { id } = Id.parse(request.params);
    const me = request.userId;
    const [post] = await sql`
      SELECT ${postColumns(sql, me)} FROM posts p WHERE p.id = ${id} AND ${visibleTo(sql, me)}`;
    if (!post) throw new HttpError(404, "Not found");
    const comments = await sql`
      SELECT c.id, c.body, c.created_at AS "createdAt",
             json_build_object('id', u.id, 'displayName', u.display_name) AS user
      FROM comments c JOIN users u ON u.id = c.user_id JOIN posts p ON p.id = c.post_id
      WHERE c.post_id = ${id} AND ${readableFrom(sql, me, sql`c.user_id`)}
      ORDER BY c.created_at, c.id`;
    return { ...post, comments };
  });

  app.put("/posts/:id/response", async (request, reply) => {
    const { id } = Id.parse(request.params);
    const me = request.userId;
    await sql.begin(async (tx) => {
      const post = await findPost(tx as unknown as Sql, id, me);
      const definition = isPostType(post.type) ? getDefinition(post.type) : undefined;
      if (!post.mentioned || !definition?.response) throw new HttpError(403, "You cannot respond to this");
      const payload = definition.response(post.payload).parse((request.body as { payload?: unknown })?.payload);
      const [saved] = await tx`
        INSERT INTO responses (post_id, user_id, payload) VALUES (${id}, ${me}, ${tx.json(payload as never)})
        ON CONFLICT (post_id, user_id) DO UPDATE SET payload = EXCLUDED.payload
        RETURNING (xmax = 0) AS first`;
      // Changing your mind does not alert the author again.
      if (saved!.first) {
        await tx`INSERT INTO notifications (user_id, actor_id, post_id, kind)
                 VALUES (${post.author_id}, ${me}, ${id}, 'response')`;
      }
    });
    return reply.status(204).send();
  });

  app.post("/posts/:id/comments", async (request, reply) => {
    const { id } = Id.parse(request.params);
    const { body } = z.object({ body: z.string().trim().min(1).max(1000) }).parse(request.body);
    const me = request.userId;
    await sql.begin(async (tx) => {
      const post = await findPost(tx as unknown as Sql, id, me);
      const isAuthor = post.author_id === me;
      if (!isAuthor && !post.mentioned) throw new HttpError(403, "Only the people in this post can comment");
      await tx`INSERT INTO comments (post_id, user_id, body) VALUES (${id}, ${me}, ${body})`;
      // The author's comments alert the mentioned friends; everyone else's alert the author.
      await tx`
        INSERT INTO notifications (user_id, actor_id, post_id, kind)
        SELECT who, ${me}, ${id}, 'comment' FROM (
          SELECT t.user_id AS who FROM post_tags t
            JOIN friend_edges f ON f.user_id = ${post.author_id} AND f.friend_id = t.user_id
           WHERE t.post_id = ${id} AND ${isAuthor}
          UNION SELECT ${post.author_id}::uuid WHERE NOT ${isAuthor}
        ) recipients`;
    });
    return reply.status(201).send({ ok: true });
  });

  // The author deletes the post. A mentioned friend removes only their own mention.
  app.delete("/posts/:id", async (request, reply) => {
    const { id } = Id.parse(request.params);
    const me = request.userId;
    const deleted = await sql`DELETE FROM posts WHERE id = ${id} AND author_id = ${me} RETURNING 1`;
    if (!deleted.length) {
      const untagged = await sql`DELETE FROM post_tags WHERE post_id = ${id} AND user_id = ${me} RETURNING 1`;
      if (!untagged.length) throw new HttpError(404, "Not found");
      await sql`DELETE FROM notifications WHERE post_id = ${id} AND user_id = ${me}`;
    }
    return reply.status(204).send();
  });

  app.get("/notifications", async (request) => {
    const me = request.userId;
    const items = await sql`
      SELECT n.id, n.kind, n.post_id AS "postId", n.created_at AS "createdAt", n.read_at IS NULL AS unread,
             p.type, json_build_object('id', u.id, 'displayName', u.display_name) AS actor
      FROM notifications n JOIN posts p ON p.id = n.post_id JOIN users u ON u.id = n.actor_id
      WHERE n.user_id = ${me} AND ${visibleTo(sql, me)} AND ${readableFrom(sql, me, sql`n.actor_id`)}
      ORDER BY n.created_at DESC, n.id LIMIT 40`;
    return { items, unread: items.filter((n) => n.unread).length };
  });

  app.post("/notifications/read", async (request, reply) => {
    await sql`UPDATE notifications SET read_at = now() WHERE user_id = ${request.userId} AND read_at IS NULL`;
    return reply.status(204).send();
  });
};
