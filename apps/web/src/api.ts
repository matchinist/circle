import type { PostType } from "@circle/shared";
import { isSignedIn, supabase, supabaseApi } from "./supabase.ts";

export interface Person {
  id: string;
  displayName: string;
}

export interface User extends Person {
  isDemo?: boolean;
  skills?: { skill: string; count: number }[];
}

export interface Post {
  id: string;
  type: PostType;
  payload: any;
  createdAt: string;
  author: Person;
  mentioned: Person[];
  responses: { user: Person; payload: any }[];
  commentCount: number;
  comments?: { id: string; user: Person; body: string; createdAt: string }[];
}

export interface Alert {
  id: string;
  kind: "mention" | "response" | "comment";
  type: PostType;
  postId: string;
  actor: Person;
  createdAt: string;
  unread: boolean;
}

const TOKEN_KEY = "circle.token";
export const session = {
  // With Supabase, its own library keeps the session; we only need to know there is one.
  get: () => (supabase ? (isSignedIn() ? "supabase" : null) : localStorage.getItem(TOKEN_KEY)),
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export async function api<T = void>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  if (supabase) return (await supabaseApi(method, path, body)) as T;
  const token = session.get();
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(body !== undefined && { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    session.clear();
    location.reload();
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error ?? "Something went wrong");
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}
