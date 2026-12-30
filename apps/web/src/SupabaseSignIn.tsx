import { useState, type FormEvent } from "react";
import { Brand } from "./SignIn.tsx";
import { supabase } from "./supabase.ts";

export function SupabaseSignIn({ invite }: { invite: string | null }) {
  const [joining, setJoining] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email")).trim();
    const password = String(data.get("password"));
    setBusy(true);
    setError("");
    setMessage("");
    const result = joining
      ? await supabase!.auth.signUp({
          email,
          password,
          options: {
            data: { name: String(data.get("name")).trim() },
            // Where the confirmation email leads, if the project asks for one.
            emailRedirectTo: location.origin + (invite ? `/invite/${invite}` : "/"),
          },
        })
      : await supabase!.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (result.error) return setError(result.error.message);
    if (result.data.session) return location.reload();
    setMessage(`Check ${email} to confirm your address, then sign in.`);
    setJoining(false);
  }

  return (
    <main className="login">
      <Brand />
      {invite && <p role="status">You have a friend's invite. {joining ? "Sign up" : "Sign in"} to accept it.</p>}
      <form className="card" onSubmit={submit}>
        <h2>{joining ? "Create your account" : "Sign in"}</h2>
        {joining && (
          <label>
            Your name, as friends will see it
            <input name="name" autoComplete="name" required maxLength={60} />
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete={joining ? "new-password" : "current-password"} required minLength={joining ? 8 : 1} />
        </label>
        <button className="primary wide" disabled={busy}>
          {joining ? "Sign up" : "Sign in"}
        </button>
        {message && <p role="status">{message}</p>}
        {error && <p role="alert">{error}</p>}
        <button
          type="button"
          className="text"
          onClick={() => {
            setJoining(!joining);
            setError("");
          }}
        >
          {joining ? "I already have an account" : "Create a new account"}
        </button>
      </form>
    </main>
  );
}
