import { MAX_FRIENDS } from "@circle/shared";
import { useState } from "react";
import { api, type User } from "./api.ts";

export function Friends({ friends, onChange }: { friends: User[]; onChange: () => void }) {
  const [link, setLink] = useState("");
  const [error, setError] = useState("");

  async function invite() {
    try {
      const { token } = await api<{ token: string }>("POST", "/invites");
      setLink(`${location.origin}/invite/${token}`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function remove(friend: User) {
    if (!confirm(`Remove ${friend.displayName} from your close friends?`)) return;
    await api("DELETE", `/friends/${friend.id}`).catch((e: Error) => setError(e.message));
    onChange();
  }

  return (
    <>
      <section className="card">
        <p>
          {friends.length} of {MAX_FRIENDS} close friends
        </p>
        <button onClick={invite} disabled={friends.length >= MAX_FRIENDS}>
          Create invite link
        </button>
        {link && (
          <label>
            Send this to one friend. It works once and expires in 7 days.
            <input readOnly value={link} onFocus={(e) => e.target.select()} />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
      {friends.map((friend) => (
        <div className="card row" key={friend.id}>
          <span>{friend.displayName}</span>
          <button className="link" onClick={() => remove(friend)}>
            Remove
          </button>
        </div>
      ))}
    </>
  );
}
