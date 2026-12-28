import { useEffect, useState } from "react";
import { api, type Interaction, type User } from "./api.ts";
import { Avatar } from "./brand.tsx";
import { InteractionForm } from "./Composer.tsx";
import { TYPE_UI } from "./types.ts";

interface Page {
  items: Interaction[];
  nextCursor: string | null;
}

export function Feed({ me, version, onChange }: { me: User; version: number; onChange: () => void }) {
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState("");

  useEffect(() => {
    let stale = false;
    api<Page>("GET", "/feed")
      .then((first) => !stale && setPage(first))
      .catch((e: Error) => !stale && setError(e.message));
    return () => {
      stale = true;
    };
  }, [version]);

  async function loadMore() {
    try {
      const next = await api<Page>("GET", `/feed?cursor=${page!.nextCursor}`);
      setPage({ items: [...page!.items, ...next.items], nextCursor: next.nextCursor });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (error) return <p role="alert">{error}</p>;
  if (!page) return <p>Loading…</p>;
  if (!page.items.length) return <p className="muted">Nothing here yet.</p>;

  return (
    <>
      {page.items.map((item) => (
        <Item key={item.id} item={item} me={me} onChange={onChange} />
      ))}
      {page.nextCursor && <button onClick={loadMore}>Load more</button>}
    </>
  );
}

function Item({ item, me, onChange }: { item: Interaction; me: User; onChange: () => void }) {
  const [replying, setReplying] = useState(false);
  const name = (user: User) => (user.id === me.id ? "you" : user.displayName);
  const mine = item.actor.id === me.id || item.recipient.id === me.id;
  const { category, title, artist, year, url, text, note, happenedOn } = item.payload;

  async function remove() {
    if (!confirm("Delete this for everyone?")) return;
    await api("DELETE", `/interactions/${item.id}`).catch((e: Error) => alert(e.message));
    onChange();
  }

  return (
    <article className="card">
      <div className="who">
        <Avatar name={item.actor.displayName} />
        <p>
          <strong className="name">{name(item.actor)}</strong> {TYPE_UI[item.type].verb}{" "}
          <strong>{name(item.recipient)}</strong>
          {category && ` for ${category}`}
        </p>
        <span className="tag">{TYPE_UI[item.type].label}</span>
      </div>
      {item.parentText && <blockquote>{item.parentText}</blockquote>}
      {title && (
        <p>
          {title}
          {artist && ` by ${artist}`}
          {year && ` (${year})`}
        </p>
      )}
      {text && <p className="body">{text}</p>}
      {note && <p className="body">{note}</p>}
      {url && (
        <a href={String(url)} target="_blank" rel="noreferrer">
          Open link
        </a>
      )}
      <p className="muted">
        {new Date(item.createdAt).toLocaleString()}
        {happenedOn && ` · happened on ${happenedOn}`}
        {mine && (
          <button className="link" onClick={remove}>
            Delete
          </button>
        )}
        {item.type === "question" && item.recipient.id === me.id && (
          <button className="link" onClick={() => setReplying(!replying)}>
            Answer
          </button>
        )}
      </p>
      {replying && (
        <InteractionForm
          type="answer"
          recipientId={item.actor.id}
          parentId={item.id}
          onSent={() => {
            setReplying(false);
            onChange();
          }}
        />
      )}
    </article>
  );
}
