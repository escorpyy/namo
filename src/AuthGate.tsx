import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { createAuthClient } from "better-auth/client";

export const authClient = createAuthClient();
export const signOut = async () => { await authClient.signOut(); window.location.reload(); };

/** Shows the app only to a signed-in user. */
export default function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"checking" | "in" | "out">("checking");
  const [email, setEmail] = useState(""), [password, setPassword] = useState("");
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { void authClient.getSession().then(({ data }) => setState(data ? "in" : "out")); }, []);
  if (state === "checking") return null;
  if (state === "in") return <>{children}</>;

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    const r = await authClient.signIn.email({ email, password });
    if (r.error) { setError(r.error.status === 429 ? "Too many attempts. Wait a few minutes." : r.error.message || "Could not sign in."); setBusy(false); }
    else window.location.reload();
  }
  const input = "h-9 rounded border border-slate-300 px-2";
  return (
    <div className="flex h-screen items-center justify-center bg-slate-100">
      <form onSubmit={submit} className="grid w-80 gap-3 rounded border border-slate-200 bg-white p-6 text-[13px]">
        <h1 className="text-[18px] font-semibold">Sign in to NamoErp</h1>
        <label className="grid gap-1">Email<input className={input} type="email" autoComplete="username" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="grid gap-1">Password<input className={input} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {error && <p role="alert" className="text-rose-700">{error}</p>}
        <button className="h-9 rounded bg-slate-800 text-white disabled:opacity-50" disabled={busy}>Sign in</button>
      </form>
    </div>
  );
}
