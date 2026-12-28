import { getDefinition, isInteractionType } from "@circle/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Sql } from "../db.ts";
import { HttpError } from "../errors.ts";
import { interactionColumns, visibleTo } from "../feed.ts";

const CreateBody = z.object({
  type: z.string(),
  recipientId: z.uuid(),
  parentId: z.uuid().optional(),
  payload: z.unknown(),
});

const FeedQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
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

export const interactionRoutes = (sql: Sql): FastifyPluginAsync => async (app) => {
  app.post("/interactions", async (request, reply) => {
    const body = CreateBody.parse(request.body);
    const { type, recipientId, parentId } = body;
    if (!isInteractionType(type)) throw new HttpError(400, "Unknown interaction type");
    const definition = getDefinition(type);
    const payload = definition.payload.parse(body.payload);
    if (Boolean(definition.replyTo) !== Boolean(parentId)) {
      throw new HttpError(400, definition.replyTo ? "parentId is required" : "parentId is not allowed");
    }

    const created = await sql.begin(async (tx) => {
      // The row lock stops the friendship being removed while we write.
      const friends = await tx`
        SELECT 1 FROM friendships
        WHERE user_a = LEAST(${request.userId}::uuid, ${recipientId}::uuid)
          AND user_b = GREATEST(${request.userId}::uuid, ${recipientId}::uuid)
        FOR SHARE`;
      if (!friends.length) throw new HttpError(403, "You can only interact with your friends");

      if (parentId) {
        // A reply goes from the parent's recipient back to the parent's author.
        const [parent] = await tx`
          SELECT type FROM interactions
          WHERE id = ${parentId} AND actor_id = ${recipientId} AND recipient_id = ${request.userId}`;
        if (!parent || !definition.replyTo!.includes(parent.type)) {
          throw new HttpError(400, "You cannot reply to that interaction");
        }
      }

      const [row] = await tx`
        INSERT INTO interactions (type, actor_id, recipient_id, parent_id, payload)
        VALUES (${type}, ${request.userId}, ${recipientId}, ${parentId ?? null}, ${tx.json(payload as never)})
        RETURNING id`;
      return row!;
    });
    return reply.status(201).send({ id: created.id });
  });

  app.get("/feed", async (request) => {
    const { limit, cursor } = FeedQuery.parse(request.query);
    let after = sql``;
    if (cursor) {
      const [createdAt, id] = decodeCursor(cursor);
      after = sql`AND (i.created_at, i.id) < (${createdAt}::timestamptz, ${id}::uuid)`;
    }
    const rows = await sql`
      SELECT ${interactionColumns(sql)}
      FROM interactions i
      JOIN users a ON a.id = i.actor_id
      JOIN users r ON r.id = i.recipient_id
      WHERE ${visibleTo(sql, request.userId)} ${after}
      ORDER BY i.created_at DESC, i.id DESC
      LIMIT ${limit + 1}`;
    const items = rows.slice(0, limit);
    const last = rows.length > limit ? items.at(-1) : undefined;
    return { items, nextCursor: last ? encodeCursor(last as unknown as { createdAt: Date; id: string }) : null };
  });

  // Either side can remove an interaction: authors retract, recipients clear things about themselves.
  app.delete("/interactions/:id", async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const deleted = await sql`
      DELETE FROM interactions
      WHERE id = ${id} AND (actor_id = ${request.userId} OR recipient_id = ${request.userId})
      RETURNING 1`;
    if (!deleted.length) throw new HttpError(404, "Not found");
    return reply.status(204).send();
  });
};
