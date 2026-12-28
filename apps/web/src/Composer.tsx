import { getDefinition, INTERACTION_TYPES, type InteractionType } from "@circle/shared";
import { useState, type FormEvent } from "react";
import { api, type User } from "./api.ts";
import { TYPE_UI, type Field } from "./types.ts";

// Replies are started from the feed item they answer, not from here.
const STARTERS = (Object.keys(INTERACTION_TYPES) as InteractionType[]).filter((t) => !getDefinition(t).replyTo);

export function Composer({ friends, onSent }: { friends: User[]; onSent: () => void }) {
  const [type, setType] = useState<InteractionType>("praise");
  const [recipientId, setRecipientId] = useState("");

  const [open, setOpen] = useState(false);

  if (!friends.length) return <p className="muted">Invite a friend from the Friends tab to get started.</p>;

  // Closed by default, so the feed is what you see first.
  if (!open) {
    return (
      <button className="card compose" onClick={() => setOpen(true)}>
        Share something with a friend…
      </button>
    );
  }

  return (
    <section className="card">
      <label>
        To
        <select value={recipientId} onChange={(e) => setRecipientId(e.target.value)}>
          <option value="">Choose a friend</option>
          {friends.map((friend) => (
            <option key={friend.id} value={friend.id}>
              {friend.displayName}
            </option>
          ))}
        </select>
      </label>
      <label>
        What
        <select value={type} onChange={(e) => setType(e.target.value as InteractionType)}>
          {STARTERS.map((t) => (
            <option key={t} value={t}>
              {TYPE_UI[t].label}
            </option>
          ))}
        </select>
      </label>
      <InteractionForm key={type} type={type} recipientId={recipientId} onSent={onSent} />
    </section>
  );
}

export function InteractionForm(props: {
  type: InteractionType;
  recipientId: string;
  parentId?: string;
  onSent: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const payload: Record<string, string | number> = {};
    for (const field of TYPE_UI[props.type].fields) {
      const value = String(data.get(field.name) ?? "").trim();
      if (value) payload[field.name] = field.kind === "number" ? Number(value) : value;
    }
    setBusy(true);
    setError("");
    try {
      const { type, recipientId, parentId } = props;
      await api("POST", "/interactions", { type, recipientId, parentId, payload });
      form.reset();
      props.onSent();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit}>
      {TYPE_UI[props.type].fields.map((field) => (
        <label key={field.name}>
          {field.label}
          {field.optional && <span className="muted"> (optional)</span>}
          <Input field={field} />
        </label>
      ))}
      <button disabled={busy || !props.recipientId}>Send</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

function Input({ field }: { field: Field }) {
  const common = { name: field.name, required: !field.optional };
  if (field.options) {
    return (
      <select {...common}>
        {field.options.map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
    );
  }
  if (field.kind === "textarea") return <textarea {...common} rows={3} />;
  return <input {...common} type={field.kind ?? "text"} />;
}
