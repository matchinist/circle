import { MAX_FRIENDS } from "@circle/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect } from "../src/db.ts";
import { migrate } from "../src/migrations.ts";

const url = process.env.TEST_DATABASE_URL ?? "postgres://circle:circle@localhost:5432/circle_test";
// The tests wipe every table, so refuse anything that is not clearly a test database.
if (!new URL(url).pathname.endsWith("_test")) throw new Error("Test database name must end in _test");

const sql = connect(url);
const app = buildApp({ sql, devAuth: true });

beforeAll(() => migrate(sql));
beforeEach(async () => {
  await sql`TRUNCATE users CASCADE`;
});
afterAll(async () => {
  await app.close();
  await sql.end();
});

async function signUp(handle: string) {
  const res = await app.inject({ method: "POST", url: "/auth/dev-login", payload: { handle } });
  const { user, token } = res.json();
  const call = (method: "GET" | "POST" | "DELETE", path: string, payload?: object) =>
    app.inject({ method, url: path, payload, headers: { authorization: `Bearer ${token}` } });
  return { id: user.id as string, call };
}
type User = Awaited<ReturnType<typeof signUp>>;

async function befriend(a: User, b: User) {
  const { token } = (await a.call("POST", "/invites")).json();
  return b.call("POST", `/invites/${token}/accept`);
}

const praise = (from: User, to: User) =>
  from.call("POST", "/interactions", { type: "praise", recipientId: to.id, payload: { category: "cooking" } });

const feedIds = async (user: User) =>
  (await user.call("GET", "/feed")).json().items.map((i: { id: string }) => i.id);

async function trio() {
  const [ann, bob, cat] = [await signUp("ann"), await signUp("bob"), await signUp("cat")];
  await befriend(ann, bob);
  await befriend(ann, cat);
  await befriend(bob, cat);
  return { ann, bob, cat };
}

describe("feed visibility", () => {
  it("shows an interaction between two of my friends", async () => {
    const { ann, bob, cat } = await trio();
    const { id } = (await praise(bob, cat)).json();
    expect(await feedIds(ann)).toEqual([id]);
  });

  it("hides it when only one side is my friend", async () => {
    const { ann, bob } = await trio();
    const dan = await signUp("dan");
    await befriend(bob, dan);
    await praise(bob, dan);
    expect(await feedIds(ann)).toEqual([]);
  });

  it("hides it once the two sides stop being friends", async () => {
    const { ann, bob, cat } = await trio();
    await praise(bob, cat);
    await bob.call("DELETE", `/friends/${cat.id}`);
    for (const user of [ann, bob, cat]) expect(await feedIds(user)).toEqual([]);
  });

  it("paginates without gaps or repeats", async () => {
    const { ann, bob, cat } = await trio();
    for (let n = 0; n < 5; n++) await praise(bob, cat);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { items: { id: string }[]; nextCursor: string | null } = (
        await ann.call("GET", `/feed?limit=2${cursor ? `&cursor=${cursor}` : ""}`)
      ).json();
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(5);
    expect(seen).toHaveLength(5);
  });
});

describe("interactions", () => {
  it("requires friendship and a valid payload", async () => {
    const { ann, bob } = await trio();
    const dan = await signUp("dan");
    expect((await praise(dan, ann)).statusCode).toBe(403);
    const bad = await ann.call("POST", "/interactions", {
      type: "song_suggestion",
      recipientId: bob.id,
      payload: { title: "x", url: "javascript:alert(1)" },
    });
    expect(bad.statusCode).toBe(400);
  });

  it("lets only the person asked answer a question", async () => {
    const { ann, bob, cat } = await trio();
    const question = (
      await ann.call("POST", "/interactions", { type: "question", recipientId: bob.id, payload: { text: "Why?" } })
    ).json();
    const answer = (from: User) =>
      from.call("POST", "/interactions", {
        type: "answer",
        recipientId: ann.id,
        parentId: question.id,
        payload: { text: "Because" },
      });
    expect((await answer(cat)).statusCode).toBe(400);
    expect((await answer(bob)).statusCode).toBe(201);
    const [latest] = (await cat.call("GET", "/feed")).json().items;
    expect(latest).toMatchObject({ type: "answer", parentText: "Why?" });
  });
});

describe("friends", () => {
  it("makes invites single-use", async () => {
    const [ann, bob, cat] = [await signUp("ann"), await signUp("bob"), await signUp("cat")];
    const { token } = (await ann.call("POST", "/invites")).json();
    expect((await bob.call("POST", `/invites/${token}/accept`)).statusCode).toBe(200);
    expect((await cat.call("POST", `/invites/${token}/accept`)).statusCode).toBe(404);
  });

  it("holds the limit under concurrent accepts", async () => {
    const host = await signUp("host");
    for (let n = 0; n < MAX_FRIENDS - 1; n++) await befriend(host, await signUp(`friend_${n}`));
    const late = [await signUp("late_1"), await signUp("late_2"), await signUp("late_3")];
    const statuses = (await Promise.all(late.map((user) => befriend(host, user)))).map((r) => r.statusCode);
    expect(statuses.sort()).toEqual([200, 409, 409]);
    expect((await host.call("GET", "/friends")).json().friends).toHaveLength(MAX_FRIENDS);
  });
});
