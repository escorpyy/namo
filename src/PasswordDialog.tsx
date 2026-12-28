import { useState, type FormEvent } from "react";
import { authClient } from "./AuthGate";
import { accountApi } from "./api";

export default function PasswordDialog({ isOwner, onClose }: { isOwner: boolean; onClose: () => void }) {
  const [email, setEmail] = useState(""), [current, setCurrent] = useState(""), [next, setNext] = useState("");
  const [message, setMessage] = useState(""), [busy, setBusy] = useState(false);
  const other = email.trim() !== "";
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setMessage("");
    try {
      if (other) await accountApi.setPassword(email.trim(), next);
      else {
        const r = await authClient.changePassword({ currentPassword: current, newPassword: next, revokeOtherSessions: true });
        if (r.error) throw new Error(r.error.message || "Could not change the password.");
      }
      setMessage("Password saved."); setCurrent(""); setNext("");
    } catch (err) { setMessage((err as Error).message); }
    setBusy(false);
  }
  const input = "h-9 rounded border border-slate-300 px-2";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <form onSubmit={submit} className="grid w-80 gap-3 rounded border border-slate-200 bg-white p-5 text-[13px] text-slate-800">
        <h2 className="text-[16px] font-semibold">Password</h2>
        {isOwner && <label className="grid gap-1">Another user’s email (leave empty for your own)
          <input className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>}
        {!other && <label className="grid gap-1">Current password
          <input className={input} type="password" autoComplete="current-password" autoFocus required value={current} onChange={(e) => setCurrent(e.target.value)} /></label>}
        <label className="grid gap-1">New password (8 characters or more)
          <input className={input} type="password" autoComplete="new-password" minLength={8} required value={next} onChange={(e) => setNext(e.target.value)} /></label>
        {message && <p role="status">{message}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="h-8 rounded border border-slate-300 px-3" onClick={onClose}>Close</button>
          <button className="h-8 rounded bg-slate-800 px-3 text-white disabled:opacity-50" disabled={busy}>Save</button>
        </div>
      </form>
    </div>
  );
}
