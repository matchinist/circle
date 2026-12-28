import { useEffect, useState, type FormEvent } from "react";
import { api, session } from "./api.ts";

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
    <main>
      <h1>Circle</h1>
      {sent ? (
        <section className="card">
          <p>Check {email} for your sign-in link. It works for 15 minutes.</p>
          <button className="link" onClick={() => setSent(false)}>
            Use a different address
          </button>
        </section>
      ) : (
        <form className="card" onSubmit={submit}>
          <label>
            Email
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <button>Email me a sign-in link</button>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
    </main>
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
    <main>
      <h1>Circle</h1>
      {link && (
        <form className="card" onSubmit={submit}>
          <p>Signing in as {link.email}</p>
          {link.isNew && (
            <label>
              Your name, as friends will see it
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
            </label>
          )}
          <button>Sign in</button>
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
