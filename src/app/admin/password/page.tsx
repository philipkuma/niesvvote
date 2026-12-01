import { requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { changePassword } from "../actions";

export const dynamic = "force-dynamic";

const ERR: Record<string, string> = {
  current: "Your current password is not correct.",
  short: "Use at least 12 characters.",
  mismatch: "The two new passwords do not match.",
  same: "Choose a password different from the current one.",
};

export default async function Password({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const u = await requireStaff();
  const { e, ok } = await searchParams;
  return (
    <>
      <h1>Change your password</h1>
      <AdminNav user={u} />
      {ok && <div className="alert ok">Password changed. Other signed-in sessions for your account have been ended.</div>}
      {e && ERR[e] && <div className="alert bad">{ERR[e]}</div>}
      <form action={changePassword} className="card" style={{ maxWidth: 480 }}>
        <label htmlFor="current">Current password</label>
        <input id="current" name="current" type="password" autoComplete="current-password" required />
        <label htmlFor="next">New password <span className="hint">At least 12 characters. A short sentence works well.</span></label>
        <input id="next" name="next" type="password" autoComplete="new-password" minLength={12} required />
        <label htmlFor="confirm">Confirm new password</label>
        <input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={12} required />
        <div className="actions"><button className="btn primary" type="submit">Change password</button></div>
      </form>
    </>
  );
}
