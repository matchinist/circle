import { useState, type FormEvent } from "react";
import { api, session } from "./api.ts";

/** Development sign-in only. Replace when a real provider is added. */
export function SignIn() {
  const [handle, setHandle] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const { token } = await api<{ token: string }>("POST", "/auth/dev-login", { handle });
      session.set(token);
      location.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <main>
      <h1>Circle</h1>
      <form className="card" onSubmit={submit}>
        <label>
          Username
          <input
            value={handle}
            onChange={(e) => setHandle(e.target.value.toLowerCase())}
            pattern="[a-z0-9_]{3,30}"
            title="3 to 30 letters, numbers or underscores"
            required
          />
        </label>
        <button>Sign in</button>
        <p className="muted">Development sign-in: no password.</p>
        {error && <p role="alert">{error}</p>}
      </form>
    </main>
  );
}
