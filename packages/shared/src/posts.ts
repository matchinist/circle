import { z } from "zod";

// The browser build runs under a policy that forbids generating code, so Zod must not try to.
z.config({ jitless: true });

const text = (max: number) => z.string().trim().min(1).max(max);

/** An optional http(s) link that must point at one particular service. */
const link = (service: string, allowed: (url: URL) => boolean) =>
  z
    .url({ protocol: /^https?$/ })
    .max(2000)
    .refine((value) => allowed(new URL(value)), `Use a ${service} link`)
    .optional();

const imdb = link("IMDb", (u) => /^(www\.|m\.)?imdb\.com$/.test(u.hostname));
const spotify = link("Spotify", (u) => ["open.spotify.com", "spotify.link"].includes(u.hostname));
const googleMaps = link(
  "Google Maps",
  (u) =>
    u.hostname === "maps.app.goo.gl" ||
    (u.hostname === "goo.gl" && u.pathname.startsWith("/maps")) ||
    /^maps\.google\.(com|[a-z]{2}|(com|co)\.[a-z]{2})$/.test(u.hostname) ||
    (/^(www\.)?google\.(com|[a-z]{2}|(com|co)\.[a-z]{2})$/.test(u.hostname) && u.pathname.startsWith("/maps")),
);

export const SKILLS = ["cooking", "humour", "kindness", "style", "advice", "creativity", "listening", "sport"] as const;

interface Definition {
  group: "Question" | "Suggestion" | "Praise";
  label: string;
  payload: z.ZodType<Record<string, unknown>>;
  /** What a mentioned friend can answer with, or null if they can only comment. */
  response: ((payload: any) => z.ZodType<Record<string, unknown>>) | null;
}

const suggestion = (url: ReturnType<typeof link>) =>
  z.strictObject({ title: text(200), url, note: text(500).optional() });
const stars = () => z.strictObject({ stars: z.number().int().min(1).max(5) });

export const POST_TYPES = {
  ab: {
    group: "Question",
    label: "A or B",
    payload: z.strictObject({ question: text(300), a: text(80), b: text(80) }),
    response: () => z.strictObject({ choice: z.union([z.literal(0), z.literal(1)]) }),
  },
  question: {
    group: "Question",
    label: "Ask anything",
    payload: z.strictObject({ question: text(500) }),
    response: () => z.strictObject({ text: text(1000) }),
  },
  ranking: {
    group: "Question",
    label: "Ranking",
    payload: z.strictObject({ question: text(300), items: z.array(text(80)).min(2).max(6) }),
    // order[0] is the index of the item ranked first.
    response: (payload: { items: string[] }) =>
      z.strictObject({
        order: z
          .array(z.number().int().min(0).max(payload.items.length - 1))
          .length(payload.items.length)
          .refine((order) => new Set(order).size === order.length, "Rank every item once"),
      }),
  },
  movie: { group: "Suggestion", label: "Movie", payload: suggestion(imdb), response: stars },
  music: { group: "Suggestion", label: "Music", payload: suggestion(spotify), response: stars },
  place: { group: "Suggestion", label: "Place", payload: suggestion(googleMaps), response: stars },
  praise: {
    group: "Praise",
    label: "+1 a skill",
    payload: z.strictObject({ skill: z.enum(SKILLS), note: text(500).optional() }),
    response: null,
  },
} satisfies Record<string, Definition>;

export type PostType = keyof typeof POST_TYPES;

export const isPostType = (value: string): value is PostType => Object.hasOwn(POST_TYPES, value);
export const getDefinition = (type: PostType): Definition => POST_TYPES[type];
