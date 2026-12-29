import { MAX_FRIENDS } from "@circle/shared";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect } from "../src/db.ts";
import type { Mail } from "../src/mailer.ts";
import { resetDemo } from "../src/demo.ts";
import { createPasswordAccount } from "../src/accounts.ts";
import { migrate } from "../src/migrations.ts";

const url = process.env.TEST_DATABASE_URL ?? "postgres://circle:circle@localhost:5432/circle_test";
// The tests wipe every table, so refuse anything that is not clearly a test database.
if (!new URL(url).pathname.endsWith("_test")) throw new Error("Test database name must end in _test");

const sql = connect(url);
const outbox: Mail[] = [];
const mailer = async (mail: Mail) => void outbox.push(mail);
const appUrl = "http://circle.test";
const app = buildApp({ sql, mailer, appUrl, authRateLimit: 1000 });

beforeAll(() => migrate(sql));
beforeEach(async () => {
  await sql`TRUNCATE users, login_tokens CASCADE`;
  outbox.length = 0;
});
afterAll(async () => {
  await app.close();
  await sql.end();
});

const post = (url: string, payload: object) => app.inject({ method: "POST", url: `/api${url}`, payload });

/** Asks for a sign-in link and returns the part after "#". */
async function requestLink(email: string, invite?: string) {
  await post("/auth/email", { email, invite });
  return outbox.at(-1)!.text.match(/\/signin#(\S+)/)![1]!;
}

async function signUp(name: string) {
  const link = await requestLink(`${name}@example.com`);
  const { token } = (await post("/auth/email/verify", { token: link, displayName: name })).json();
  const call = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: object) =>
    app.inject({ method, url: `/api${path}`, payload, headers: { authorization: `Bearer ${token}` } });
  const { id } = (await call("GET", "/me")).json();
  return { id: id as string, call };
}
type User = Awaited<ReturnType<typeof signUp>>;

async function befriend(a: User, b: User) {
  const { token } = (await a.call("POST", "/invites")).json();
  return b.call("POST", `/invites/${token}/accept`);
}

const praise = (from: User, to: User) =>
  from.call("POST", "/posts", { type: "praise", mentionIds: [to.id], payload: { skill: "cooking" } });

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

const create = async (from: User, type: string, to: User[], payload: object) =>
  from.call("POST", "/posts", { type, mentionIds: to.map((u) => u.id), payload });
const read = async (user: User, id: string) => (await user.call("GET", `/posts/${id}`)).json();
const alerts = async (user: User) => (await user.call("GET", "/notifications")).json();

describe("posts", () => {
  it("only mentions friends, and checks links belong to the right service", async () => {
    const { ann, bob } = await trio();
    const dan = await signUp("dan");
    expect((await praise(dan, ann)).statusCode).toBe(403);
    expect((await create(ann, "ab", [bob, dan], { question: "?", a: "x", b: "y" })).statusCode).toBe(403);
    for (const [type, good, bad] of [
      ["movie", "https://www.imdb.com/title/tt5247022/", "https://imdb.com.evil.test/x"],
      ["music", "https://open.spotify.com/track/abc", "https://spotify.example.com/x"],
      ["place", "https://www.google.com.tr/maps/place/x", "https://www.google.com/search?q=x"],
    ] as const) {
      expect((await create(ann, type, [bob], { title: "t", url: good })).statusCode).toBe(201);
      expect((await create(ann, type, [bob], { title: "t", url: bad })).statusCode).toBe(400);
      expect((await create(ann, type, [bob], { title: "t", url: "javascript:alert(1)" })).statusCode).toBe(400);
    }
  });

  it("lets only mentioned friends vote, once each, and alerts the author once", async () => {
    const { ann, bob, cat } = await trio();
    const { id } = (await create(ann, "ab", [bob], { question: "?", a: "x", b: "y" })).json();
    expect((await alerts(bob)).unread).toBe(1);
    expect((await alerts(cat)).unread).toBe(0);
    const vote = (user: User, choice: number) => user.call("PUT", `/posts/${id}/response`, { payload: { choice } });
    expect((await vote(cat, 0)).statusCode).toBe(403);
    expect((await vote(ann, 0)).statusCode).toBe(403);
    expect((await vote(bob, 2)).statusCode).toBe(400);
    expect((await vote(bob, 0)).statusCode).toBe(204);
    expect((await vote(bob, 1)).statusCode).toBe(204);
    expect((await read(cat, id)).responses).toEqual([{ user: { id: bob.id, displayName: "bob" }, payload: { choice: 1 } }]);
    expect((await alerts(ann)).unread).toBe(1);
    await ann.call("POST", "/notifications/read");
    expect((await alerts(ann)).unread).toBe(0);
  });

  it("requires a ranking to use every item once", async () => {
    const { ann, bob } = await trio();
    const { id } = (await create(ann, "ranking", [bob], { question: "?", items: ["a", "b", "c"] })).json();
    const rank = (order: number[]) => bob.call("PUT", `/posts/${id}/response`, { payload: { order } });
    expect((await rank([0, 0, 1])).statusCode).toBe(400);
    expect((await rank([0, 1])).statusCode).toBe(400);
    expect((await rank([2, 0, 1])).statusCode).toBe(204);
  });

  it("shows a group post to outsiders only if everyone in it is their friend", async () => {
    const { ann, bob, cat } = await trio();
    const dan = await signUp("dan");
    await befriend(ann, dan);
    const { id } = (await create(ann, "question", [bob, dan], { question: "?" })).json();
    expect(await feedIds(bob)).toEqual([id]);
    expect(await feedIds(cat)).toEqual([]);
    await befriend(cat, dan);
    expect(await feedIds(cat)).toEqual([id]);
    expect((await cat.call("POST", `/posts/${id}/comments`, { body: "hi" })).statusCode).toBe(403);
  });

  it("hides replies from co-mentioned people who are not your friends", async () => {
    const { ann, bob } = await trio();
    const dan = await signUp("dan");
    await befriend(ann, dan);
    const { id } = (await create(ann, "question", [bob, dan], { question: "?" })).json();
    await dan.call("POST", `/posts/${id}/comments`, { body: "from dan" });
    expect((await read(ann, id)).comments).toHaveLength(1);
    expect((await read(bob, id)).comments).toHaveLength(0);
  });

  it("lets a mentioned friend remove themselves, and the author delete", async () => {
    const { ann, bob, cat } = await trio();
    const { id } = (await create(ann, "praise", [bob, cat], { skill: "humour" })).json();
    expect((await bob.call("GET", "/me")).json().skills).toEqual([{ skill: "humour", count: 1 }]);
    expect((await bob.call("DELETE", `/posts/${id}`)).statusCode).toBe(204);
    expect((await bob.call("GET", "/me")).json().skills).toEqual([]);
    expect((await read(cat, id)).mentioned).toHaveLength(1);
    expect((await ann.call("DELETE", `/posts/${id}`)).statusCode).toBe(204);
    expect(await feedIds(cat)).toEqual([]);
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

describe("email sign-in", () => {
  const email = "eve@example.com";

  it("asks a new person for a name, then signs in once per link", async () => {
    const token = await requestLink(" Eve@Example.com ");
    expect((await post("/auth/email/check", { token })).json()).toEqual({ email, isNew: true });
    expect((await post("/auth/email/verify", { token })).statusCode).toBe(400);
    expect((await post("/auth/email/verify", { token, displayName: "Eve" })).statusCode).toBe(200);
    expect((await post("/auth/email/verify", { token, displayName: "Eve" })).statusCode).toBe(404);

    const again = await requestLink(email);
    expect((await post("/auth/email/verify", { token: again })).statusCode).toBe(200);
    expect(await sql`SELECT 1 FROM users`).toHaveLength(1);
  });

  it("rejects expired links", async () => {
    const token = await requestLink(email);
    await sql`UPDATE login_tokens SET expires_at = now() - interval '1 second'`;
    expect((await post("/auth/email/verify", { token, displayName: "Eve" })).statusCode).toBe(404);
  });

  it("sends at most three live links to one address, without saying so", async () => {
    for (let n = 0; n < 5; n++) expect((await post("/auth/email", { email })).statusCode).toBe(202);
    expect(outbox).toHaveLength(3);
  });

  it("limits requests from one address", async () => {
    const limited = buildApp({ sql, mailer, appUrl, authRateLimit: 2 });
    const statuses: number[] = [];
    for (let n = 0; n < 3; n++) {
      const res = await limited.inject({ method: "POST", url: "/api/auth/email", payload: { email: `${n}@example.com` } });
      statuses.push(res.statusCode);
    }
    await limited.close();
    expect(statuses).toEqual([202, 202, 429]);
  });

  it("carries an invite in the link and ends the session on sign-out", async () => {
    const ann = await signUp("ann");
    const { token: invite } = (await ann.call("POST", "/invites")).json();
    expect(await requestLink(email, invite)).toMatch(new RegExp(`\\.${invite}$`));
    const bob = await signUp("bob");
    expect((await bob.call("GET", `/invites/${invite}`)).json()).toEqual({ inviterId: ann.id, inviterName: "ann" });
    expect((await bob.call("POST", "/auth/sign-out")).statusCode).toBe(204);
    expect((await bob.call("GET", "/me")).statusCode).toBe(401);
  });
});

describe("serving the web app", () => {
  it("serves pages and keeps the API under /api", async () => {
    const webDir = await mkdtemp(join(tmpdir(), "circle-web-"));
    await writeFile(join(webDir, "index.html"), "<title>Circle</title>");
    const site = buildApp({ sql, mailer, appUrl, webDir });
    for (const url of ["/", "/signin", "/invite/abc"]) {
      expect((await site.inject(url)).body).toContain("<title>Circle</title>");
    }
    expect((await site.inject("/api/health")).json()).toEqual({ ok: true });
    expect((await site.inject("/api/nope")).statusCode).toBe(404);
    expect((await site.inject("/api/feed")).statusCode).toBe(401);
    await site.close();
  });
});

describe("blocking", () => {
  it("ends the friendship, hides the exchanges and refuses invites in both directions", async () => {
    const { ann, bob, cat } = await trio();
    await praise(ann, bob);
    expect((await ann.call("POST", "/blocks", { userId: bob.id })).statusCode).toBe(204);

    for (const user of [ann, bob, cat]) expect(await feedIds(user)).toEqual([]);
    expect((await praise(bob, ann)).statusCode).toBe(403);
    expect((await befriend(ann, bob)).statusCode).toBe(404);
    const { token } = (await bob.call("POST", "/invites")).json();
    expect((await ann.call("GET", `/invites/${token}`)).statusCode).toBe(404);
    expect((await ann.call("POST", `/invites/${token}/accept`)).statusCode).toBe(404);
    expect((await ann.call("GET", "/blocks")).json().blocked).toEqual([{ id: bob.id, displayName: "bob" }]);
    expect((await bob.call("GET", "/blocks")).json().blocked).toEqual([]);
  });

  it("can only be undone by the person who blocked", async () => {
    const { ann, bob } = await trio();
    await ann.call("POST", "/blocks", { userId: bob.id });
    await bob.call("DELETE", `/blocks/${ann.id}`);
    expect((await befriend(ann, bob)).statusCode).toBe(404);
    await ann.call("DELETE", `/blocks/${bob.id}`);
    expect((await befriend(ann, bob)).statusCode).toBe(200);
  });

  it("rejects blocking yourself or nobody", async () => {
    const ann = await signUp("ann");
    expect((await ann.call("POST", "/blocks", { userId: ann.id.toUpperCase() })).statusCode).toBe(400);
    const nobody = "00000000-0000-4000-8000-000000000000";
    expect((await ann.call("POST", "/blocks", { userId: nobody })).statusCode).toBe(404);
  });
});

describe("account deletion", () => {
  it("removes the account and everything tied to it, and nothing else", async () => {
    const { ann, bob, cat } = await trio();
    await praise(ann, bob);
    await praise(cat, ann);
    const kept = (await praise(bob, cat)).json().id;
    await ann.call("POST", "/invites");
    await requestLink("ann@example.com");

    expect((await ann.call("DELETE", "/me")).statusCode).toBe(204);
    expect((await ann.call("GET", "/me")).statusCode).toBe(401);
    expect(await feedIds(bob)).toEqual([kept]);
    expect((await bob.call("GET", "/friends")).json().friends).toHaveLength(1);
    expect(await sql`SELECT 1 FROM users WHERE email = 'ann@example.com'`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM login_tokens`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM invites WHERE inviter_id = ${ann.id}`).toHaveLength(0);
  });
});

describe("demo account", () => {
  const demoPassword = "correct-horse-battery";
  const site = () => buildApp({ sql, mailer, appUrl, demoPassword });
  const login = (app_: ReturnType<typeof site>, password: string) =>
    app_.inject({ method: "POST", url: "/api/auth/demo", payload: { username: "demo", password } });

  it("is off unless a password is configured", async () => {
    expect((await post("/auth/demo", { username: "demo", password: demoPassword })).statusCode).toBe(404);
  });

  it("opens a filled feed that cannot reach real accounts", async () => {
    await resetDemo(sql, true);
    await resetDemo(sql, true);
    const demo = site();
    expect((await login(demo, "wrong-password")).statusCode).toBe(403);
    const headers = { authorization: `Bearer ${(await login(demo, demoPassword)).json().token}` };
    const get = async (url: string) => (await demo.inject({ url: `/api${url}`, headers })).json();
    expect((await get("/me")).isDemo).toBe(true);
    expect((await get("/feed")).items).toHaveLength(6);

    const real = await signUp("ann");
    expect(await feedIds(real)).toEqual([]);
    const { token } = (await real.call("POST", "/invites")).json();
    for (const [method, url] of [["POST", "/invites"], ["POST", `/invites/${token}/accept`], ["DELETE", "/me"]] as const) {
      expect((await demo.inject({ method, url: `/api${url}`, headers })).statusCode).toBe(403);
    }
    await demo.close();

    await resetDemo(sql, false);
    expect(await sql`SELECT 1 FROM users`).toHaveLength(1);
  });
});

describe("password accounts", () => {
  const login = (username: string, password: string) => post("/auth/password", { username, password });

  it("signs in with the generated password, and resetting replaces it", async () => {
    const first = await createPasswordAccount(sql, { email: "Cat@Example.com", username: "Cat" });
    expect((await login("cat", "wrong")).statusCode).toBe(403);
    expect((await login("nobody", first.password)).statusCode).toBe(403);
    const { token } = (await login("CAT", first.password)).json();
    const me = () => app.inject({ url: "/api/me", headers: { authorization: `Bearer ${token}` } });
    expect((await me()).json().displayName).toBe("Cat");

    const second = await createPasswordAccount(sql, { email: "cat@example.com", username: "Cat" });
    expect((await me()).statusCode).toBe(401);
    expect((await login("cat", first.password)).statusCode).toBe(403);
    expect((await login("cat", second.password)).statusCode).toBe(200);
    expect(await sql`SELECT 1 FROM users`).toHaveLength(1);
  });

  it("refuses the reserved demo names", async () => {
    await expect(createPasswordAccount(sql, { email: "a@example.com", username: "demo" })).rejects.toThrow();
    await expect(createPasswordAccount(sql, { email: "demo@demo.invalid", username: "abc" })).rejects.toThrow();
  });
});
