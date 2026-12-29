import { useEffect, useState } from "react";
import { api, type Post, type User } from "./api.ts";
import { PostCard } from "./PostCard.tsx";

interface Page {
  items: Post[];
  nextCursor: string | null;
}

export function Feed({ me, version, focus, onChange }: { me: User; version: number; focus?: string; onChange: () => void }) {
  const [page, setPage] = useState<Page>();
  const [size, setSize] = useState(20);
  const [pinned, setPinned] = useState<Post>();
  const [error, setError] = useState("");

  useEffect(() => {
    let stale = false;
    api<Page>("GET", `/feed?limit=${size}`)
      .then((next) => !stale && setPage(next))
      .catch((e: Error) => !stale && setError(e.message));
    return () => {
      stale = true;
    };
  }, [version, size]);

  // A post opened from an alert is shown first, even if it is far down the feed.
  useEffect(() => {
    setPinned(undefined);
    if (focus) api<Post>("GET", `/posts/${focus}`).then(setPinned).catch((e: Error) => setError(e.message));
  }, [focus, version]);

  if (!page) return <p className="empty">{error || "Loading…"}</p>;
  const items = pinned ? [pinned, ...page.items.filter((p) => p.id !== pinned.id)] : page.items;

  return (
    <>
      {error && <p role="alert">{error}</p>}
      {!items.length && <p className="empty">Nothing yet. Tap the plus to start something with a friend.</p>}
      {items.map((post) => (
        <PostCard key={`${post.id}:${post.id === focus}`} post={post} me={me} focused={post.id === focus} onChange={onChange} />
      ))}
      {page.nextCursor && size < 50 && (
        <button className="text" onClick={() => setSize(50)}>
          Show more
        </button>
      )}
    </>
  );
}
