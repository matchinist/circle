import { useCallback, useEffect, useState } from "react";
import { api, session, type User } from "./api.ts";
import { Logo } from "./brand.tsx";
import { Composer } from "./Composer.tsx";
import { Feed } from "./Feed.tsx";
import { Friends } from "./Friends.tsx";
import { ConfirmSignIn, SignIn } from "./SignIn.tsx";

const INVITE_KEY = "circle.invite";

// Take tokens out of the address bar, keeping an invite across sign-in.
let signInToken: string | undefined;
const invitePath = location.pathname.match(/^\/invite\/([\w-]+)$/);
if (invitePath) {
  sessionStorage.setItem(INVITE_KEY, invitePath[1]!);
  history.replaceState(null, "", "/");
} else if (location.pathname === "/signin") {
  const [token, invite] = location.hash.slice(1).split(".");
  signInToken = token || undefined;
  if (invite) sessionStorage.setItem(INVITE_KEY, invite);
  history.replaceState(null, "", "/");
}

export function App() {
  if (signInToken) return <ConfirmSignIn token={signInToken} />;
  return session.get() ? <Home /> : <SignIn invite={sessionStorage.getItem(INVITE_KEY)} />;
}

function Home() {
  const [me, setMe] = useState<User>();
  const [friends, setFriends] = useState<User[]>([]);
  const [tab, setTab] = useState<"feed" | "friends">("feed");
  const [invite, setInvite] = useState(() => sessionStorage.getItem(INVITE_KEY));
  const [inviter, setInviter] = useState<{ inviterId: string; inviterName: string }>();
  const [notice, setNotice] = useState("");
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    Promise.all([api<User>("GET", "/me"), api<{ friends: User[] }>("GET", "/friends")])
      .then(([user, list]) => {
        setMe(user);
        setFriends(list.friends);
      })
      .catch((error: Error) => setNotice(error.message));
  }, [version]);

  // Name the inviter, so nobody accepts a stranger by mistake.
  useEffect(() => {
    if (!invite) return;
    api<{ inviterId: string; inviterName: string }>("GET", `/invites/${invite}`)
      .then(setInviter)
      .catch((error: Error) => {
        setNotice(error.message);
        closeInvite();
      });
  }, [invite]);

  function closeInvite() {
    sessionStorage.removeItem(INVITE_KEY);
    setInvite(null);
  }

  async function blockInviter() {
    if (!confirm(`Block ${inviter!.inviterName}?`)) return;
    try {
      await api("POST", "/blocks", { userId: inviter!.inviterId });
      setNotice(`${inviter!.inviterName} is blocked.`);
      refresh();
    } catch (error) {
      setNotice((error as Error).message);
    }
    closeInvite();
  }

  async function acceptInvite() {
    try {
      await api("POST", `/invites/${invite}/accept`);
      setNotice("You are now friends.");
      refresh();
    } catch (error) {
      setNotice((error as Error).message);
    }
    closeInvite();
  }

  if (!me) return <main>{notice || "Loading…"}</main>;

  return (
    <main>
      <header>
        <h1 className="wordmark">
          <Logo size={32} /> Circle
        </h1>
        <span>
          {me.displayName}{" "}
          <button
            className="link"
            onClick={async () => {
              await api("POST", "/auth/sign-out").catch(() => {});
              session.clear();
              location.reload();
            }}
          >
            Sign out
          </button>
        </span>
      </header>

      {invite && inviter && (
        <section className="card">
          <p>{inviter.inviterName} invited you to be close friends.</p>
          <button onClick={acceptInvite}>Accept invite</button>{" "}
          <button className="link" onClick={closeInvite}>
            Ignore
          </button>
          <button className="link" onClick={blockInviter}>
            Block
          </button>
        </section>
      )}
      {notice && <p role="status">{notice}</p>}
      {me.isDemo && <p className="muted">Demo account with made-up people. It resets when the app restarts.</p>}

      <nav>
        <button aria-pressed={tab === "feed"} onClick={() => setTab("feed")}>
          Feed
        </button>
        <button aria-pressed={tab === "friends"} onClick={() => setTab("friends")}>
          Friends ({friends.length})
        </button>
      </nav>

      {tab === "feed" ? (
        <>
          <Composer friends={friends} onSent={refresh} />
          <Feed me={me} version={version} onChange={refresh} />
        </>
      ) : (
        <Friends friends={friends} isDemo={me.isDemo} onChange={refresh} />
      )}
    </main>
  );
}
