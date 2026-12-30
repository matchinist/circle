import { useEffect, useState, type FormEvent } from "react";
import { api, session } from "./api.ts";
import { Logo } from "./brand.tsx";

/** Set for the GitHub Pages build, which has no server behind it yet. */
const PREVIEW = import.meta.env.VITE_PREVIEW === "true";

export function SignIn({ invite }: { invite: string | null }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await api("POST", "/auth/email", { email, invite: invite ?? undefined });
      setSent(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <main className="login">
      <Brand />
      {PREVIEW && <p role="status">Not open yet. Sign-in is coming soon.</p>}
      <fieldset className="plain" disabled={PREVIEW}>
      {sent ? (
        <section className="card">
          <p>Check {email} for your sign-in link. It works for 15 minutes.</p>
          <button className="text" onClick={() => setSent(false)}>
            Use a different address
          </button>
        </section>
      ) : (
        <form className="card" onSubmit={submit}>
          <label>
            Email
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <button className="primary wide">Email me a sign-in link</button>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
      <PasswordSignIn />
      </fieldset>
    </main>
  );
}

function Brand() {
  return (
    <div className="brand">
      <Logo size={88} />
      <h1>Circle</h1>
      <p className="pitch">
        Your 30 closest people. Ask, suggest, cheer.
      </p>
    </div>
  );
}

function PasswordSignIn() {
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      const username = String(data.get("username")).trim();
      // The shared demo account has its own route.
      const path = username.toLowerCase() === "demo" ? "/auth/demo" : "/auth/password";
      const { token } = await api<{ token: string }>("POST", path, {
        username,
        password: data.get("password"),
      });
      session.set(token);
      location.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>Or use a password</h2>
      <label>
        Username
        <input name="username" autoComplete="username" required />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <button className="primary wide">Sign in</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

/** Where the emailed link lands. Signing in takes a click, and shows which address it is for. */
export function ConfirmSignIn({ token }: { token: string }) {
  const [link, setLink] = useState<{ email: string; isNew: boolean }>();
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ email: string; isNew: boolean }>("POST", "/auth/email/check", { token })
      .then(setLink)
      .catch((e: Error) => setError(e.message));
  }, [token]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const result = await api<{ token: string }>("POST", "/auth/email/verify", {
        token,
        displayName: link!.isNew ? name : undefined,
      });
      session.set(result.token);
      location.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <main className="login">
      <Brand />
      {link && (
        <form className="card" onSubmit={submit}>
          <p>Signing in as {link.email}</p>
          {link.isNew && (
            <label>
              Your name, as friends will see it
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
            </label>
          )}
          <button className="primary wide">Sign in</button>
        </form>
      )}
      {error && (
        <>
          <p role="alert">{error}</p>
          <a href="/">Back to start</a>
        </>
      )}
      {!link && !error && <p>Loading…</p>}
    </main>
  );
}
