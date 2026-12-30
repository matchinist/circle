import { getDefinition } from "@circle/shared";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, type Post, type User } from "./api.ts";
import { ago, Avatar, Icon } from "./brand.tsx";

const HEADLINES = {
  ab: "asked",
  question: "asked",
  ranking: "wants a ranking from",
  movie: "suggested a film to",
  music: "suggested music to",
  place: "suggested a place to",
  praise: "gave a +1 to",
};

export function PostCard({ post, me, focused, onChange }: { post: Post; me: User; focused?: boolean; onChange: () => void }) {
  const [open, setOpen] = useState(Boolean(focused));
  const [detail, setDetail] = useState<Post>();
  const [error, setError] = useState("");
  const current = detail ?? post;
  const isMentioned = current.mentioned.some((p) => p.id === me.id);
  const isAuthor = current.author.id === me.id;
  const name = (p: { id: string; displayName: string }) => (p.id === me.id ? "you" : p.displayName);

  const load = useCallback(async () => {
    try {
      setDetail(await api<Post>("GET", `/posts/${post.id}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [post.id]);

  // Reload an open thread whenever the feed refreshes.
  useEffect(() => {
    if (open) void load();
  }, [open, load, post]);

  async function act(request: () => Promise<unknown>) {
    setError("");
    try {
      await request();
      if (open) await load();
      onChange();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }

  const respond = (payload: object) => act(() => api("PUT", `/posts/${post.id}/response`, { payload }));

  async function comment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = String(new FormData(form).get("body"));
    if (await act(() => api("POST", `/posts/${post.id}/comments`, { body }))) form.reset();
  }

  function remove() {
    if (!confirm(isAuthor ? "Delete this post for everyone?" : "Remove your mention from this post?")) return;
    void act(() => api("DELETE", `/posts/${post.id}`));
  }

  const names = current.mentioned.map(name);
  const who = names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} others` : names.join(", ");

  return (
    <article className={`post ${getDefinition(current.type).group.toLowerCase()}`} id={`post-${post.id}`}>
      <header>
        <Avatar name={current.author.displayName} />
        <p>
          <strong className="cap">{name(current.author)}</strong> {HEADLINES[current.type]} <strong>{who}</strong>
          <small>
            <span className="tag">{getDefinition(current.type).label}</span>
            {ago(current.createdAt)}
          </small>
        </p>
      </header>

      <Body post={current} me={me} canRespond={isMentioned} respond={respond} />

      <footer>
        <button className="text" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="comment" size={18} />
          {current.commentCount ? `${current.commentCount} comment${current.commentCount > 1 ? "s" : ""}` : isMentioned || isAuthor ? "Comment" : "Open"}
        </button>
        {(isAuthor || isMentioned) && (
          <button className="text quiet" onClick={remove}>
            {isAuthor ? "Delete" : "Remove me"}
          </button>
        )}
      </footer>

      {open && (
        <div className="thread">
          {detail?.comments?.map((c) => (
            <div key={c.id} className="comment">
              <Avatar name={c.user.displayName} small />
              <p>
                <strong>{c.user.displayName}</strong> {c.body}
                <small>{ago(c.createdAt)}</small>
              </p>
            </div>
          ))}
          {(isAuthor || isMentioned) && (
            <form className="inline" onSubmit={comment}>
              <input name="body" placeholder="Write a comment" aria-label="Write a comment" required maxLength={1000} autoComplete="off" />
              <button className="primary">Send</button>
            </form>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

interface BodyProps {
  post: Post;
  me: User;
  canRespond: boolean;
  respond: (payload: object) => Promise<boolean>;
}

function Body({ post, me, canRespond, respond }: BodyProps) {
  const { payload, responses } = post;
  const mine = responses.find((r) => r.user.id === me.id)?.payload;

  if (post.type === "ab") {
    return (
      <>
        <p className="lead">{payload.question}</p>
        <div className="two">
          {[payload.a, payload.b].map((label, choice) => {
            const voters = responses.filter((r) => r.payload.choice === choice);
            const share = responses.length ? Math.round((voters.length / responses.length) * 100) : 0;
            return (
              <button
                key={choice}
                className="choice"
                aria-pressed={mine?.choice === choice}
                disabled={!canRespond}
                onClick={() => respond({ choice })}
                style={{ "--share": `${share}%` } as React.CSSProperties}
              >
                <span>{label}</span>
                {responses.length > 0 && <b>{share}%</b>}
                <small>{voters.length ? voters.map((v) => v.user.displayName).join(", ") : "No votes"}</small>
              </button>
            );
          })}
        </div>
      </>
    );
  }

  if (post.type === "question") {
    return (
      <>
        <p className="lead">{payload.question}</p>
        {responses.map((r) => (
          <blockquote key={r.user.id}>
            <strong>{r.user.displayName}</strong> {r.payload.text}
          </blockquote>
        ))}
        {canRespond && !mine && (
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              void respond({ text: new FormData(e.currentTarget).get("text") });
            }}
          >
            <input name="text" placeholder="Your answer" aria-label="Your answer" required maxLength={1000} autoComplete="off" />
            <button className="primary">Answer</button>
          </form>
        )}
      </>
    );
  }

  if (post.type === "ranking") return <Ranking post={post} mine={mine} canRespond={canRespond} respond={respond} />;

  if (post.type === "praise") {
    return (
      <>
        <p className="skill">
          <b>+1</b> <span>{payload.skill}</span>
        </p>
        {payload.note && <p className="note">{payload.note}</p>}
      </>
    );
  }

  const average = responses.length ? responses.reduce((sum, r) => sum + r.payload.stars, 0) / responses.length : 0;
  const service = { movie: "IMDb", music: "Spotify", place: "Google Maps" }[post.type];
  return (
    <>
      <div className="suggestion">
        <span className="glyph suggestion">
          <Icon name={post.type} />
        </span>
        <span>
          <strong>{payload.title}</strong>
          {payload.url && (
            <a href={payload.url} target="_blank" rel="noreferrer">
              Open in {service}
            </a>
          )}
        </span>
      </div>
      {payload.note && <p className="note">{payload.note}</p>}
      <div className="rating">
        {canRespond && (
          <span role="group" aria-label="Your rating">
            {[1, 2, 3, 4, 5].map((stars) => (
              <button key={stars} className={stars <= (mine?.stars ?? 0) ? "star on" : "star"} onClick={() => respond({ stars })} aria-label={`${stars} of 5`} aria-pressed={mine?.stars === stars}>
                ★
              </button>
            ))}
          </span>
        )}
        <small>{responses.length ? `${average.toFixed(1)} from ${responses.map((r) => r.user.displayName).join(", ")}` : "Not rated yet"}</small>
      </div>
    </>
  );
}

function Ranking({ post, mine, canRespond, respond }: { post: Post; mine?: { order: number[] } } & Pick<BodyProps, "canRespond" | "respond">) {
  const items: string[] = post.payload.items;
  const [order, setOrder] = useState<number[]>(mine?.order ?? items.map((_, i) => i));
  const [editing, setEditing] = useState(!mine);

  // Combined result: a lower average position ranks higher.
  const combined = items
    .map((label, i) => ({ label, score: post.responses.reduce((sum, r) => sum + r.payload.order.indexOf(i), 0) }))
    .sort((a, b) => a.score - b.score);

  const moveUp = (position: number) => {
    const next = [...order];
    [next[position - 1], next[position]] = [next[position]!, next[position - 1]!];
    setOrder(next);
  };

  return (
    <>
      <p className="lead">{post.payload.question}</p>
      {canRespond && editing ? (
        <>
          <ol className="rank">
            {order.map((item, position) => (
              <li key={item}>
                <span>{items[item]}</span>
                {position > 0 && (
                  <button className="icon" onClick={() => moveUp(position)} aria-label={`Move ${items[item]} up`}>
                    <Icon name="up" size={18} />
                  </button>
                )}
              </li>
            ))}
          </ol>
          <button
            className="primary"
            onClick={async () => {
              if (await respond({ order })) setEditing(false);
            }}
          >
            Submit ranking
          </button>
        </>
      ) : (
        <>
          <ol className="rank">
            {combined.map((row) => (
              <li key={row.label}>
                <span>{row.label}</span>
              </li>
            ))}
          </ol>
          <small className="muted">
            {post.responses.length ? `Combined from ${post.responses.map((r) => r.user.displayName).join(", ")}` : "No rankings yet"}
          </small>
          {canRespond && (
            <button className="text" onClick={() => setEditing(true)}>
              Change mine
            </button>
          )}
        </>
      )}
    </>
  );
}
