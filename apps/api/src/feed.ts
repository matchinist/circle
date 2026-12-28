import type { Sql } from "./db.ts";

/**
 * The single visibility rule, used by every read of interactions:
 *   1. actor and recipient are still friends, and
 *   2. each of them is either the viewer or one of the viewer's friends.
 */
export const visibleTo = (sql: Sql, viewerId: string) => sql`
  EXISTS (SELECT 1 FROM friendships f
          WHERE f.user_a = LEAST(i.actor_id, i.recipient_id)
            AND f.user_b = GREATEST(i.actor_id, i.recipient_id))
  AND (i.actor_id = ${viewerId} OR i.actor_id IN (SELECT friend_id FROM friend_edges WHERE user_id = ${viewerId}))
  AND (i.recipient_id = ${viewerId} OR i.recipient_id IN (SELECT friend_id FROM friend_edges WHERE user_id = ${viewerId}))
`;

export const interactionColumns = (sql: Sql) => sql`
  i.id, i.type, i.payload, i.parent_id AS "parentId", i.created_at AS "createdAt",
  (SELECT p.payload->>'text' FROM interactions p WHERE p.id = i.parent_id) AS "parentText",
  json_build_object('id', a.id, 'handle', a.handle, 'displayName', a.display_name) AS actor,
  json_build_object('id', r.id, 'handle', r.handle, 'displayName', r.display_name) AS recipient
`;
