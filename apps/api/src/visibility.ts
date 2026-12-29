import type { Sql } from "./db.ts";

export const friendIds = (sql: Sql, userId: string) => sql`SELECT friend_id FROM friend_edges WHERE user_id = ${userId}`;

/** Mentions that still count: the person is still a friend of the author. Expects posts as "p". */
const activeTags = (sql: Sql) => sql`
  post_tags t JOIN friend_edges f ON f.user_id = p.author_id AND f.friend_id = t.user_id
  WHERE t.post_id = p.id`;

/**
 * The single rule for who sees a post. Someone must still be mentioned, and the viewer is
 *   1. the author, or
 *   2. one of the mentioned friends, or
 *   3. a friend of the author AND of every mentioned person.
 */
export const visibleTo = (sql: Sql, viewerId: string) => sql`
  EXISTS (SELECT 1 FROM ${activeTags(sql)})
  AND (
    p.author_id = ${viewerId}
    OR EXISTS (SELECT 1 FROM ${activeTags(sql)} AND t.user_id = ${viewerId})
    OR (p.author_id IN (${friendIds(sql, viewerId)})
        AND NOT EXISTS (SELECT 1 FROM ${activeTags(sql)} AND t.user_id NOT IN (${friendIds(sql, viewerId)})))
  )`;

/** Within a visible post, the viewer only reads replies from the author, themselves and their friends. */
export const readableFrom = (sql: Sql, viewerId: string, column: ReturnType<Sql>) => sql`
  (${column} = p.author_id OR ${column} = ${viewerId} OR ${column} IN (${friendIds(sql, viewerId)}))`;

const person = (sql: Sql, alias: ReturnType<Sql>) =>
  sql`json_build_object('id', ${alias}.id, 'displayName', ${alias}.display_name)`;

export const postColumns = (sql: Sql, viewerId: string) => sql`
  p.id, p.type, p.payload, p.created_at AS "createdAt",
  (SELECT ${person(sql, sql`u`)} FROM users u WHERE u.id = p.author_id) AS author,
  (SELECT coalesce(json_agg(${person(sql, sql`u`)} ORDER BY u.display_name, u.id), '[]')
     FROM users u
    WHERE u.id IN (SELECT t.user_id FROM ${activeTags(sql)})
      AND NOT EXISTS (SELECT 1 FROM blocks b
                      WHERE (b.blocker_id = u.id AND b.blocked_id = ${viewerId})
                         OR (b.blocker_id = ${viewerId} AND b.blocked_id = u.id))) AS mentioned,
  (SELECT coalesce(json_agg(json_build_object('user', ${person(sql, sql`u`)}, 'payload', r.payload)
                            ORDER BY r.created_at), '[]')
     FROM responses r JOIN users u ON u.id = r.user_id
    WHERE r.post_id = p.id AND ${readableFrom(sql, viewerId, sql`r.user_id`)}) AS responses,
  (SELECT count(*)::int FROM comments c
    WHERE c.post_id = p.id AND ${readableFrom(sql, viewerId, sql`c.user_id`)}) AS "commentCount"`;
