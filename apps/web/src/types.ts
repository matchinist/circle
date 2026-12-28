import { PRAISE_CATEGORIES, type InteractionType } from "@circle/shared";

export interface Field {
  name: string;
  label: string;
  kind?: "textarea" | "number" | "date" | "url";
  options?: readonly string[];
  optional?: boolean;
}

/** How each action type looks. The type checker requires an entry for every type in packages/shared. */
export const TYPE_UI: Record<InteractionType, { label: string; verb: string; fields: Field[] }> = {
  praise: {
    label: "Praise",
    verb: "praised",
    fields: [
      { name: "category", label: "For", options: PRAISE_CATEGORIES },
      { name: "note", label: "Why", kind: "textarea", optional: true },
    ],
  },
  song_suggestion: {
    label: "Song",
    verb: "suggested a song to",
    fields: [
      { name: "title", label: "Title" },
      { name: "artist", label: "Artist", optional: true },
      { name: "url", label: "Link", kind: "url", optional: true },
      { name: "note", label: "Why", kind: "textarea", optional: true },
    ],
  },
  movie_suggestion: {
    label: "Movie",
    verb: "suggested a movie to",
    fields: [
      { name: "title", label: "Title" },
      { name: "year", label: "Year", kind: "number", optional: true },
      { name: "note", label: "Why", kind: "textarea", optional: true },
    ],
  },
  question: { label: "Question", verb: "asked", fields: [{ name: "text", label: "Question", kind: "textarea" }] },
  answer: { label: "Answer", verb: "answered", fields: [{ name: "text", label: "Answer", kind: "textarea" }] },
  note: { label: "Note", verb: "wrote to", fields: [{ name: "text", label: "Note", kind: "textarea" }] },
  memory: {
    label: "Memory",
    verb: "shared a memory with",
    fields: [
      { name: "text", label: "What happened", kind: "textarea" },
      { name: "happenedOn", label: "When", kind: "date", optional: true },
    ],
  },
};
