import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { POST_TYPES, SKILLS } from "@circle/shared";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// A database of its own: these tests replace whole schemas.
const base = new URL(process.env.TEST_DATABASE_URL ?? "postgres://circle:circle@localhost:5432/circle_test");
if (!base.pathname.endsWith("_test")) throw new Error("Test database name must end in _test");
const url = new URL(base);
url.pathname = "/circle_supabase_test";

const admin = postgres(base.href, { onnotice: () => {} });
let sql: postgres.Sql;
const file = (path: string) => readFile(new URL(`../../../supabase/${path}`, import.meta.url), "utf8");

beforeAll(async () => {
  const [exists] = await admin`SELECT 1 FROM pg_database WHERE datname = 'circle_supabase_test'`;
  if (!exists) await admin`CREATE DATABASE circle_supabase_test`;
  sql = postgres(url.href, { onnotice: () => {} });
  await sql.unsafe(await file("test/stub.sql"));
  const schema = await file("schema.sql");
  await sql.unsafe(schema);
  await sql.unsafe(schema); // running it twice must work
});
beforeEach(async () => {
  await sql`TRUNCATE auth.users CASCADE`;
});
afterAll(async () => {
  await sql.end();
  await admin.end();
});

/** Calls a function as the browser would: in the "authenticated" role, with this person's id. */
async function call(userId: string | null, name: string, args: unknown[] = [], role = "authenticated"): Promise<any> {
  return sql.begin(async (tx) => {
    await tx`SELECT set_config('request.jwt.claim.sub', ${userId ?? ""}, true)`;
    await tx.unsafe(`SET LOCAL ROLE ${role}`);
    const list = args.map((_, i) => `$${i + 1}`).join(", ");
    const [row] = await tx.unsafe(`SELECT public.${name}(${list}) AS result`, args as never[]);
    return row!.result;
  });
}

async function signUp(name: string) {
  const id = randomUUID();
  await sql`INSERT INTO auth.users (id, email) VALUES (${id}, ${name + "@example.com"})`;
  await call(id, "create_profile", [name]);
  return id;
}
async function befriend(a: string, b: string) {
  const { token } = await call(a, "create_invite");
  return call(b, "accept_invite", [token]);
}
async function trio() {
  const [ann, bob, cat] = [await signUp("ann"), await signUp("bob"), await signUp("cat")];
  await befriend(ann, bob);
  await befriend(ann, cat);
  await befriend(bob, cat);
  return { ann, bob, cat };
}
const post = (from: string, type: string, to: string[], payload: object) =>
  call(from, "create_post", [type, to, payload]).then((r) => r.id as string);
const feed = async (user: string) => (await call(user, "feed")).items.map((p: { id: string }) => p.id);

describe("supabase schema", () => {
  it("gives visitors and the signed-in no way to the tables or helpers", async () => {
    const ann = await signUp("ann");
    for (const role of ["anon", "authenticated"]) {
      await expect(
        sql.begin(async (tx) => {
          await tx.unsafe(`SET LOCAL ROLE ${role}`);
          await tx`SELECT * FROM circle.users`;
        }),
      ).rejects.toThrow(/permission denied/);
    }
    await expect(call(ann, "me", [], "anon")).rejects.toThrow(/permission denied/);
    await expect(call(null, "feed")).rejects.toThrow(/Sign in required/);
  });

  it("asks a new person for a name", async () => {
    const id = randomUUID();
    await sql`INSERT INTO auth.users (id) VALUES (${id})`;
    expect(await call(id, "me")).toBeNull();
    await expect(call(id, "friends")).rejects.toThrow(/Sign in required/);
    await call(id, "create_profile", ["  Eve "]);
    expect((await call(id, "me")).displayName).toBe("Eve");
  });

  it("holds the friend limit and makes invites single-use", async () => {
    const host = await signUp("host");
    const { token } = await call(host, "create_invite");
    const [a, b] = [await signUp("a"), await signUp("b")];
    await call(a, "accept_invite", [token]);
    await expect(call(b, "accept_invite", [token])).rejects.toThrow(/invalid/);
    for (let n = 0; n < 28; n++) await befriend(host, await signUp(`f${n}`));
    const late = [await signUp("late1"), await signUp("late2")];
    const results = await Promise.allSettled(late.map((user) => befriend(host, user)));
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await call(host, "friends")).friends).toHaveLength(30);
  });

  it("shows posts by the visibility rule and takes replies only from the mentioned", async () => {
    const { ann, bob, cat } = await trio();
    const dan = await signUp("dan");
    await befriend(ann, dan);
    const id = await post(ann, "ab", [bob, dan], { question: "?", a: "x", b: "y" });
    expect(await feed(bob)).toEqual([id]);
    expect(await feed(cat)).toEqual([]);
    await expect(call(cat, "get_post", [id])).rejects.toThrow(/Not found/);
    await expect(call(cat, "respond", [id, { choice: 0 }])).rejects.toThrow(/Not found/);
    await befriend(cat, dan);
    expect(await feed(cat)).toEqual([id]);
    await expect(call(cat, "respond", [id, { choice: 0 }])).rejects.toThrow(/cannot respond/);
    await expect(call(bob, "respond", [id, { choice: 2 }])).rejects.toThrow(/Choose/);
    await call(bob, "respond", [id, { choice: 0 }]);
    await call(bob, "respond", [id, { choice: 1 }]);
    await call(dan, "add_comment", [id, "from dan"]);
    expect((await call(ann, "get_post", [id])).comments).toHaveLength(1);
    expect((await call(bob, "get_post", [id])).comments).toHaveLength(0);
    expect((await call(ann, "notifications")).unread).toBe(2);
    await call(ann, "read_notifications");
    expect((await call(ann, "notifications")).unread).toBe(0);
  });

  it("validates posts and rankings in the database", async () => {
    const { ann, bob } = await trio();
    const bad = [
      ["movie", { title: "t", url: "https://imdb.com.evil.test/x" }],
      ["movie", { title: "t", url: "https://imdb.com@evil.test/" }],
      ["music", { title: "t", url: "javascript:alert(1)" }],
      ["place", { title: "t", url: "https://www.google.com/search?q=x" }],
      ["praise", { skill: "lying" }],
      ["ab", { question: "?", a: "x" }],
      ["nonsense", {}],
    ] as const;
    for (const [type, payload] of bad) await expect(post(ann, type, [bob], payload)).rejects.toThrow();
    await post(ann, "movie", [bob], { title: "t", url: "https://www.imdb.com/title/tt5247022/" });
    await post(ann, "place", [bob], { title: "t", url: "https://maps.app.goo.gl/abc" });
    await post(ann, "place", [bob], { title: "t", url: "https://www.google.com.tr/maps/place/x" });
    const id = await post(ann, "ranking", [bob], { question: "?", items: ["a", "b", "c"] });
    await expect(call(bob, "respond", [id, { order: [0, 0, 1] }])).rejects.toThrow(/once/);
    await call(bob, "respond", [id, { order: [2, 0, 1] }]);
  });

  it("accepts every kind of post and skill the app offers", async () => {
    const { ann, bob } = await trio();
    for (const skill of SKILLS) await post(ann, "praise", [bob], { skill });
    const samples: Record<keyof typeof POST_TYPES, object> = {
      ab: { question: "?", a: "a", b: "b" },
      question: { question: "?" },
      ranking: { question: "?", items: ["a", "b"] },
      movie: { title: "t" },
      music: { title: "t", url: "https://open.spotify.com/track/x" },
      place: { title: "t" },
      praise: { skill: "cooking" },
    };
    for (const [type, payload] of Object.entries(samples)) await post(ann, type, [bob], payload);
  });

  it("blocks, pages through the feed and deletes accounts", async () => {
    const { ann, bob, cat } = await trio();
    for (let n = 0; n < 3; n++) await post(bob, "praise", [cat], { skill: "humour" });
    const first = await call(ann, "feed", [2]);
    const last = first.items.at(-1);
    const rest = await call(ann, "feed", [2, last.createdAt, last.id]);
    expect([first.items.length, rest.items.length, rest.nextCursor]).toEqual([2, 1, null]);

    await call(ann, "block", [bob]);
    expect(await feed(ann)).toEqual([]);
    await expect(befriend(ann, bob)).rejects.toThrow(/invalid/);

    await call(cat, "delete_account");
    expect(await feed(bob)).toEqual([]);
    expect(await sql`SELECT 1 FROM circle.users`).toHaveLength(2);
  });
});
