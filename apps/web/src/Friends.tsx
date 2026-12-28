import { MAX_FRIENDS } from "@circle/shared";
import { useCallback, useEffect, useState } from "react";
import { api, session, type User } from "./api.ts";
import { Avatar } from "./brand.tsx";

interface Props {
  friends: User[];
  isDemo?: boolean;
  onChange: () => void;
}

export function Friends({ friends, isDemo, onChange }: Props) {
  const [link, setLink] = useState("");
  const [error, setError] = useState("");

  const [blocked, setBlocked] = useState<User[]>([]);

  const loadBlocked = useCallback(() => {
    api<{ blocked: User[] }>("GET", "/blocks")
      .then((list) => setBlocked(list.blocked))
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(loadBlocked, [loadBlocked]);

  async function block(friend: User) {
    const warning = `Block ${friend.displayName}? You will stop being friends, and neither of you can accept the other's invites.`;
    if (!confirm(warning)) return;
    await api("POST", "/blocks", { userId: friend.id }).catch((e: Error) => setError(e.message));
    loadBlocked();
    onChange();
  }

  async function unblock(user: User) {
    await api("DELETE", `/blocks/${user.id}`).catch((e: Error) => setError(e.message));
    loadBlocked();
  }

  async function deleteAccount() {
    if (prompt("This permanently deletes your account and everything sent to or from you. Type DELETE to confirm.") !== "DELETE") {
      return;
    }
    try {
      await api("DELETE", "/me");
      session.clear();
      location.assign("/");
    } catch (e) {
      setError((e as Error).message);
    }
  }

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
        <button onClick={invite} disabled={isDemo || friends.length >= MAX_FRIENDS}>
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
          <span className="who">
            <Avatar name={friend.displayName} />
            {friend.displayName}
          </span>
          <span>
            <button className="link" onClick={() => remove(friend)}>
              Remove
            </button>
            <button className="link" onClick={() => block(friend)}>
              Block
            </button>
          </span>
        </div>
      ))}

      {blocked.length > 0 && <h2>Blocked</h2>}
      {blocked.map((user) => (
        <div className="card row" key={user.id}>
          <span>{user.displayName}</span>
          <button className="link" onClick={() => unblock(user)}>
            Unblock
          </button>
        </div>
      ))}

      {!isDemo && (
        <>
          <h2>Your account</h2>
          <button className="link" onClick={deleteAccount}>
            Delete my account
          </button>
        </>
      )}
    </>
  );
}
