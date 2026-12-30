import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_KEY;

/** Set when the app is built for Supabase (GitHub Pages). Otherwise it talks to its own API server. */
export const supabase = url && key ? createClient(url, key) : null;

let signedIn = false;
export const isSignedIn = () => signedIn;

/** Reads any saved session, or the one in a confirmation link, before the app is drawn. */
export async function loadSession() {
  if (!supabase) return;
  signedIn = Boolean((await supabase.auth.getSession()).data.session);
}

async function rpc(name: string, args?: Record<string, unknown>): Promise<any> {
  const { data, error } = await supabase!.rpc(name, args);
  if (error) {
    // PGRST202 means the database script has not been run yet.
    throw new Error(error.code === "PGRST202" ? "The database is not set up yet." : error.message);
  }
  return data;
}

let profile: Promise<void> | null = null;

/** A new account has no profile yet. The screens load in parallel, so they all wait for this one. */
function ensureProfile() {
  profile ??= (async () => {
    if (await rpc("me")) return;
    const { data } = await supabase!.auth.getUser();
    const name = String(data.user?.user_metadata.name || data.user?.email?.split("@")[0] || "Friend").slice(0, 60);
    await rpc("create_profile", { p_name: name });
  })().catch((error) => {
    profile = null; // try again next time
    throw error;
  });
  return profile;
}

type Route = [method: string, path: RegExp, run: (id: string, body: any, query: URLSearchParams) => Promise<unknown>];

// The same paths the API server offers, so the screens do not care which one they use.
const ROUTES: Route[] = [
  ["GET", /^\/me$/, () => rpc("me")],
  ["DELETE", /^\/me$/, () => rpc("delete_account")],
  ["POST", /^\/auth\/sign-out$/, async () => void (await supabase!.auth.signOut())],
  ["GET", /^\/friends$/, () => rpc("friends")],
  ["DELETE", /^\/friends\/([\w-]+)$/, (id) => rpc("remove_friend", { p_id: id })],
  ["GET", /^\/blocks$/, () => rpc("blocks")],
  ["POST", /^\/blocks$/, (_, body) => rpc("block", { p_id: body.userId })],
  ["DELETE", /^\/blocks\/([\w-]+)$/, (id) => rpc("unblock", { p_id: id })],
  ["POST", /^\/invites$/, () => rpc("create_invite")],
  ["GET", /^\/invites\/([\w-]+)$/, (token) => rpc("peek_invite", { p_token: token })],
  ["POST", /^\/invites\/([\w-]+)\/accept$/, (token) => rpc("accept_invite", { p_token: token })],
  ["GET", /^\/feed$/, (_, __, query) => rpc("feed", { p_limit: Number(query.get("limit") ?? 20) })],
  ["POST", /^\/posts$/, (_, b) => rpc("create_post", { p_type: b.type, p_mention_ids: b.mentionIds, p_payload: b.payload })],
  ["GET", /^\/posts\/([\w-]+)$/, (id) => rpc("get_post", { p_id: id })],
  ["DELETE", /^\/posts\/([\w-]+)$/, (id) => rpc("delete_post", { p_id: id })],
  ["PUT", /^\/posts\/([\w-]+)\/response$/, (id, b) => rpc("respond", { p_id: id, p_payload: b.payload })],
  ["POST", /^\/posts\/([\w-]+)\/comments$/, (id, b) => rpc("add_comment", { p_id: id, p_body: b.body })],
  ["GET", /^\/notifications$/, () => rpc("notifications")],
  ["POST", /^\/notifications\/read$/, () => rpc("read_notifications")],
];

export async function supabaseApi(method: string, path: string, body?: unknown): Promise<unknown> {
  const url = new URL(path, "http://app");
  for (const [verb, pattern, run] of ROUTES) {
    const match = verb === method && url.pathname.match(pattern);
    if (!match) continue;
    if (url.pathname !== "/auth/sign-out") await ensureProfile();
    return run(match[1] ?? "", body, url.searchParams);
  }
  throw new Error("Not available");
}
