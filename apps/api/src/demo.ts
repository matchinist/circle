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

interface Story {
  minutes: number;
  type: string;
  from: Person;
  mentions: Person[];
  payload: Record<string, string | string[]>;
  responses?: Partial<Record<Person, Record<string, string | number | number[]>>>;
  comments?: [Person, string][];
}

const STORY: Story[] = [
  {
    minutes: 4, type: "praise", from: "maya", mentions: ["demo"],
    payload: { skill: "cooking", note: "That mushroom risotto. I am still thinking about it." },
  },
  {
    minutes: 25, type: "ab", from: "leo", mentions: ["demo", "nadia", "sam"],
    payload: { question: "Saturday plan?", a: "Hike early", b: "Long brunch" },
    responses: { nadia: { choice: 1 }, sam: { choice: 0 } },
    comments: [["nadia", "Brunch. I am not negotiating."]],
  },
  {
    minutes: 90, type: "ranking", from: "nadia", mentions: ["demo", "maya"],
    payload: { question: "Rank these for the road trip", items: ["Snacks", "Playlist", "Window seat"] },
    responses: { maya: { order: [1, 0, 2] } },
  },
  {
    minutes: 240, type: "music", from: "sam", mentions: ["demo", "leo"],
    payload: { title: "Weightless, Marconi Union", note: "For when you cannot sleep." },
    responses: { leo: { stars: 4 } },
  },
  {
    minutes: 600, type: "question", from: "demo", mentions: ["maya", "leo"],
    payload: { question: "What is one thing you want to try next year?" },
    responses: { maya: { text: "Pottery. Badly, at first." } },
  },
  {
    minutes: 1500, type: "movie", from: "maya", mentions: ["demo", "sam"],
    payload: { title: "Paterson", url: "https://www.imdb.com/title/tt5247022/", note: "Quiet and lovely." },
  },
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
    for (const story of STORY) {
      const [post] = await tx`
        INSERT INTO posts (author_id, type, payload, created_at)
        VALUES (${ids[story.from]}, ${story.type}, ${tx.json(story.payload)},
                now() - make_interval(mins => ${story.minutes}))
        RETURNING id`;
      for (const who of story.mentions) {
        await tx`INSERT INTO post_tags (post_id, user_id) VALUES (${post!.id}, ${ids[who]})`;
        await tx`INSERT INTO notifications (user_id, actor_id, post_id, kind, created_at)
                 VALUES (${ids[who]}, ${ids[story.from]}, ${post!.id}, 'mention',
                         now() - make_interval(mins => ${story.minutes}))`;
      }
      for (const [who, response] of Object.entries(story.responses ?? {})) {
        await tx`INSERT INTO responses (post_id, user_id, payload)
                 VALUES (${post!.id}, ${ids[who as Person]}, ${tx.json(response!)})`;
      }
      for (const [who, body] of story.comments ?? []) {
        await tx`INSERT INTO comments (post_id, user_id, body) VALUES (${post!.id}, ${ids[who]}, ${body})`;
      }
    }
  });
}
