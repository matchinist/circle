import { createHash, timingSafeEqual } from "node:crypto";
import type { Sql } from "./db.ts";

/**
 * A shared account filled with made-up people, for showing the product. ".invalid" addresses can never
 * receive email, so only the demo password opens it, and it cannot connect with real accounts.
 */
export const DEMO_USERNAME = "demo";
export const DEMO_DOMAIN = "@demo.invalid";
export const DEMO_EMAIL = `${DEMO_USERNAME}${DEMO_DOMAIN}`;

const digest = (value: string) => createHash("sha256").update(value).digest();
export const passwordMatches = (given: string, expected: string) => timingSafeEqual(digest(given), digest(expected));

const PEOPLE = { demo: "Alex Demo", maya: "Maya", leo: "Leo", nadia: "Nadia", sam: "Sam" } as const;
type Person = keyof typeof PEOPLE;

// [minutes ago, type, from, to, payload]
const STORY: [number, string, Person, Person, Record<string, string | number>][] = [
  [4, "praise", "maya", "demo", { category: "cooking", note: "That mushroom risotto. I am still thinking about it." }],
  [25, "song_suggestion", "leo", "nadia", { title: "Paper Lanterns", artist: "The Night Ferries", note: "For your train ride." }],
  [70, "memory", "nadia", "demo", { text: "The night we missed the last bus and walked home singing.", happenedOn: "2025-06-14" }],
  [180, "question", "sam", "demo", { text: "What is one thing you want to try next year?" }],
  [400, "praise", "demo", "leo", { category: "humour", note: "Nobody tells a story about a broken printer like you." }],
  [900, "movie_suggestion", "maya", "sam", { title: "The Quiet Orchard", year: 2019, note: "Bring tissues." }],
  [1500, "note", "leo", "maya", { text: "Thank you for checking on me this week. It helped." }],
];

/** Recreates the demo data, so every restart gives a clean demo. Without a password it only removes it. */
export async function resetDemo(sql: Sql, enabled: boolean) {
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(727002)`;
    await tx`DELETE FROM users WHERE email LIKE ${"%" + DEMO_DOMAIN}`;
    if (!enabled) return;

    const ids = {} as Record<Person, string>;
    for (const [key, name] of Object.entries(PEOPLE) as [Person, string][]) {
      const [user] = await tx`
        INSERT INTO users (email, display_name) VALUES (${key + DEMO_DOMAIN}, ${name}) RETURNING id`;
      ids[key] = user!.id;
    }
    const everyone = Object.values(ids).sort();
    for (const [i, a] of everyone.entries()) {
      for (const b of everyone.slice(i + 1)) await tx`INSERT INTO friendships (user_a, user_b) VALUES (${a}, ${b})`;
    }
    for (const [minutes, type, from, to, payload] of STORY) {
      await tx`INSERT INTO interactions (type, actor_id, recipient_id, payload, created_at)
               VALUES (${type}, ${ids[from]}, ${ids[to]}, ${tx.json(payload)},
                       now() - make_interval(mins => ${minutes}))`;
    }
  });
}
