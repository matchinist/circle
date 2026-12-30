import { useCallback, useEffect, useState } from "react";
import { Alerts } from "./Alerts.tsx";
import { api, session, type Alert, type User } from "./api.ts";
import { Icon, Logo, type IconName } from "./brand.tsx";
import { Create } from "./Create.tsx";
import { Feed } from "./Feed.tsx";
import { Friends } from "./Friends.tsx";
import { ConfirmSignIn, SignIn } from "./SignIn.tsx";
import { supabase } from "./supabase.ts";
import { SupabaseSignIn } from "./SupabaseSignIn.tsx";

const INVITE_KEY = "circle.invite";

// Take tokens out of the address bar, keeping an invite across sign-in.
let signInToken: string | undefined;
const invitePath = location.pathname.match(/^\/invite\/([\w-]+)$/);
if (invitePath) {
  sessionStorage.setItem(INVITE_KEY, invitePath[1]!);
  // Keep what follows "#": a confirmation link carries the new session there.
  history.replaceState(null, "", "/" + location.hash);
} else if (location.pathname === "/signin") {
  const [token, invite] = location.hash.slice(1).split(".");
  signInToken = token || undefined;
  if (invite) sessionStorage.setItem(INVITE_KEY, invite);
  history.replaceState(null, "", "/");
}

export function App() {
  if (signInToken) return <ConfirmSignIn token={signInToken} />;
  if (session.get()) return <Home />;
  const invite = sessionStorage.getItem(INVITE_KEY);
  return supabase ? <SupabaseSignIn invite={invite} /> : <SignIn invite={invite} />;
}

type Tab = "feed" | "alerts" | "friends";

function Home() {
  const [me, setMe] = useState<User>();
  const [friends, setFriends] = useState<User[]>([]);
  const [tab, setTab] = useState<Tab>("feed");
  const [creating, setCreating] = useState(false);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [focus, setFocus] = useState<string>();
  const [invite, setInvite] = useState(() => sessionStorage.getItem(INVITE_KEY));
  const [inviter, setInviter] = useState<{ inviterId: string; inviterName: string }>();
  const [notice, setNotice] = useState("");
  const [version, setVersion] = useState(0);
  const [feedVersion, setFeedVersion] = useState(0);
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

  // Check for new alerts while the page is visible, and refresh the feed when one arrives.
  const newest = alerts[0]?.id;
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== "visible") return;
      api<{ items: Alert[] }>("GET", "/notifications")
        .then((result) => setAlerts(result.items))
        .catch(() => {});
    };
    check();
    const timer = setInterval(check, 10000);
    return () => clearInterval(timer);
  }, [version]);
  useEffect(() => {
    if (newest) setFeedVersion((v) => v + 1);
  }, [newest]);

  function show(next: Tab, postId?: string) {
    setFocus(postId);
    setTab(next);
    scrollTo(0, 0);
    // Leaving the alerts list marks what you saw as read.
    if (tab === "alerts" && alerts.some((a) => a.unread)) {
      api("POST", "/notifications/read").then(refresh).catch(() => {});
    }
  }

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

  if (!me) return <main className="empty">{notice || "Loading…"}</main>;

  const unread = alerts.filter((a) => a.unread).length;
  const nav = (target: Tab, icon: IconName, label: string) => (
    <button aria-current={tab === target ? "page" : undefined} onClick={() => show(target)}>
      <Icon name={icon} />
      {label}
    </button>
  );

  return (
    <main>
      <header className="top">
        <h1>
          <Logo size={26} /> Circle
        </h1>
        <span className="who">
          <button
            className="icon bell"
            aria-label="Alerts"
            aria-current={tab === "alerts" ? "page" : undefined}
            onClick={() => show("alerts")}
          >
            <Icon name="bell" />
            {unread > 0 && <b className="badge">{unread}</b>}
          </button>
          <button
            className="text quiet"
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
          <button className="primary" onClick={acceptInvite}>Accept invite</button>{" "}
          <button className="text" onClick={closeInvite}>
            Ignore
          </button>
          <button className="text" onClick={blockInviter}>
            Block
          </button>
        </section>
      )}
      {notice && <p role="status">{notice}</p>}
      {me.isDemo && <p className="muted">Demo account with made-up people. It resets when the app restarts.</p>}

      {tab === "feed" && (
        <>
          {!!me.skills?.length && (
            <p className="skills" aria-label="Your skills">
              {me.skills.map((s) => (
                <span key={s.skill}>
                  {s.skill} <b>+{s.count}</b>
                </span>
              ))}
            </p>
          )}
          <Feed me={me} version={version + feedVersion} focus={focus} onChange={refresh} />
        </>
      )}
      {tab === "alerts" && <Alerts alerts={alerts} onOpen={(postId) => show("feed", postId)} />}
      {tab === "friends" && <Friends friends={friends} isDemo={me.isDemo} onChange={refresh} />}

      <nav className="bar">
        {nav("feed", "home", "Feed")}
        <button className="plus" onClick={() => setCreating(true)} aria-label="New post">
          <Icon name="plus" size={30} />
        </button>
        {nav("friends", "people", "Friends")}
      </nav>

      {creating && (
        <Create
          friends={friends}
          onClose={() => setCreating(false)}
          onPosted={() => {
            setCreating(false);
            show("feed");
            refresh();
          }}
        />
      )}
    </main>
  );
}
