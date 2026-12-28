import type { InteractionType } from "@circle/shared";

export interface User {
  id: string;
  displayName: string;
  isDemo?: boolean;
}

export interface Interaction {
  id: string;
  type: InteractionType;
  payload: Record<string, string | number | undefined>;
  parentId: string | null;
  parentText: string | null;
  createdAt: string;
  actor: User;
  recipient: User;
}

const TOKEN_KEY = "circle.token";
export const session = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export async function api<T = void>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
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
