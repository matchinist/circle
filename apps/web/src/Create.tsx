import { getDefinition, POST_TYPES, SKILLS, type PostType } from "@circle/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, type Person } from "./api.ts";
import { Avatar, Icon } from "./brand.tsx";

const HINTS: Record<PostType, string> = {
  ab: "Make them pick one",
  question: "Any question, in your words",
  ranking: "Ask them to order a list",
  movie: "With an IMDb link",
  music: "With a Spotify link",
  place: "With a Google Maps link",
  praise: "Recognise what they're good at",
};
const GROUPS = ["Question", "Suggestion", "Praise"] as const;
const TYPES = Object.keys(POST_TYPES) as PostType[];

const SUGGESTIONS = {
  movie: { title: "Film title", link: "IMDb link" },
  music: { title: "Song or album", link: "Spotify link" },
  place: { title: "Place name", link: "Google Maps link" },
};

/** A sheet in three steps: choose what, choose who, write it. */
export function Create({ friends, onClose, onPosted }: { friends: Person[]; onClose: () => void; onPosted: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [type, setType] = useState<PostType>();
  const [mentioned, setMentioned] = useState<string[]>([]);
  const [writing, setWriting] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const back = () => (writing ? setWriting(false) : setType(undefined));
  const toggle = (id: string) =>
    setMentioned((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  return (
    <dialog ref={dialog} className="sheet" onClose={onClose} aria-label="New post">
      <div className="sheet-head">
        {type ? (
          <button className="text" onClick={back}>
            Back
          </button>
        ) : (
          <span />
        )}
        <h2>{!type ? "Start something" : writing ? getDefinition(type).label : "Who's it for?"}</h2>
        <button className="icon" onClick={() => dialog.current?.close()} aria-label="Close">
          <Icon name="close" />
        </button>
      </div>

      {!type &&
        GROUPS.map((group) => (
          <section key={group} className={`group ${group.toLowerCase()}`}>
            <h3>{group}</h3>
            {TYPES.filter((t) => getDefinition(t).group === group).map((t) => (
              <button key={t} className="option" onClick={() => setType(t)}>
                <span className="glyph">
                  <Icon name={t} />
                </span>
                <span>
                  <strong>{getDefinition(t).label}</strong>
                  <small>{HINTS[t]}</small>
                </span>
              </button>
            ))}
          </section>
        ))}

      {type && !writing && (
        <>
          {!friends.length && <p className="empty">Invite a friend first, from the Friends tab.</p>}
          {friends.length > 1 && (
            <button className="text" onClick={() => setMentioned(mentioned.length === friends.length ? [] : friends.map((f) => f.id))}>
              {mentioned.length === friends.length ? "Clear" : "Select everyone"}
            </button>
          )}
          {friends.map((friend) => (
            <label key={friend.id} className="pick">
              <Avatar name={friend.displayName} />
              <span>{friend.displayName}</span>
              <input type="checkbox" checked={mentioned.includes(friend.id)} onChange={() => toggle(friend.id)} />
            </label>
          ))}
          <button className="primary wide" disabled={!mentioned.length} onClick={() => setWriting(true)}>
            {mentioned.length ? `Mention ${mentioned.length}` : "Choose at least one"}
          </button>
        </>
      )}

      {type && writing && (
        <Write type={type} mentionIds={mentioned} names={friends.filter((f) => mentioned.includes(f.id))} onPosted={onPosted} />
      )}
    </dialog>
  );
}

function Write({ type, mentionIds, names, onPosted }: { type: PostType; mentionIds: string[]; names: Person[]; onPosted: () => void }) {
  const [items, setItems] = useState(["", ""]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(
      [...new FormData(event.currentTarget)].map(([k, v]) => [k, String(v).trim()]).filter(([k, v]) => v && !k!.startsWith("item")),
    );
    const payload = type === "ranking" ? { ...data, items: items.map((i) => i.trim()).filter(Boolean) } : data;
    setBusy(true);
    setError("");
    try {
      await api("POST", "/posts", { type, mentionIds, payload });
      onPosted();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const field = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="field">
      {label}
      <input name={name} required maxLength={200} autoComplete="off" {...props} />
    </label>
  );
  const note = (label: string) => (
    <label className="field">
      {label}
      <textarea name="note" rows={2} maxLength={500} />
    </label>
  );

  return (
    <form onSubmit={submit}>
      <p className="muted">For {names.map((n) => n.displayName).join(", ")}</p>
      {(type === "ab" || type === "ranking" || type === "question") &&
        field("question", "Your question", { maxLength: 300, autoFocus: true })}
      {type === "ab" && (
        <div className="two">
          {field("a", "Option A", { maxLength: 80 })}
          {field("b", "Option B", { maxLength: 80 })}
        </div>
      )}
      {type === "ranking" && (
        <>
          {items.map((item, i) => (
            <label key={i} className="field">
              Item {i + 1}
              <input name={`item${i}`} value={item} required={i < 2} maxLength={80} onChange={(e) => setItems(items.map((x, j) => (j === i ? e.target.value : x)))} />
            </label>
          ))}
          {items.length < 6 && (
            <button type="button" className="text" onClick={() => setItems([...items, ""])}>
              Add item
            </button>
          )}
        </>
      )}
      {(type === "movie" || type === "music" || type === "place") && (
        <>
          {field("title", SUGGESTIONS[type].title, { autoFocus: true })}
          {field("url", `${SUGGESTIONS[type].link} (optional)`, { type: "url", required: false, maxLength: 2000 })}
          {note("Why (optional)")}
        </>
      )}
      {type === "praise" && (
        <>
          <fieldset className="chips">
            <legend>+1 for</legend>
            {SKILLS.map((skill) => (
              <label key={skill}>
                <input type="radio" name="skill" value={skill} required />
                <span>{skill}</span>
              </label>
            ))}
          </fieldset>
          {note("Say why (optional)")}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="primary wide" disabled={busy}>
        Post
      </button>
    </form>
  );
}
