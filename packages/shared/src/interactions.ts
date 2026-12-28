import { z } from "zod";

// The browser build runs under a policy that forbids generating code, so Zod must not try to.
z.config({ jitless: true });

const text = (max: number) => z.string().trim().min(1).max(max);
const webUrl = z.url({ protocol: /^https?$/ }).max(2000);

export const PRAISE_CATEGORIES = ["cooking", "humour", "kindness", "style", "advice", "creativity"] as const;

interface Definition {
  payload: z.ZodType<Record<string, unknown>>;
  /** If set, this type can only be sent as a reply to one of these types. */
  replyTo?: readonly string[];
}

/** To add an action type, add an entry here. No database migration is needed. */
export const INTERACTION_TYPES = {
  praise: {
    payload: z.strictObject({ category: z.enum(PRAISE_CATEGORIES), note: text(500).optional() }),
  },
  song_suggestion: {
    payload: z.strictObject({
      title: text(200),
      artist: text(200).optional(),
      url: webUrl.optional(),
      note: text(500).optional(),
    }),
  },
  movie_suggestion: {
    payload: z.strictObject({
      title: text(200),
      year: z.number().int().min(1888).max(2100).optional(),
      note: text(500).optional(),
    }),
  },
  question: { payload: z.strictObject({ text: text(500) }) },
  answer: { payload: z.strictObject({ text: text(2000) }), replyTo: ["question"] },
  note: { payload: z.strictObject({ text: text(2000) }) },
  memory: { payload: z.strictObject({ text: text(4000), happenedOn: z.iso.date().optional() }) },
} satisfies Record<string, Definition>;

export type InteractionType = keyof typeof INTERACTION_TYPES;

export const isInteractionType = (value: string): value is InteractionType =>
  Object.hasOwn(INTERACTION_TYPES, value);

export const getDefinition = (type: InteractionType): Definition => INTERACTION_TYPES[type];
