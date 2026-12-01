import Link from "next/link";
import { completePasswordReset } from "../../actions";

export const dynamic = "force-dynamic";

const ERR: Record<string, string> = {
  invalid: "That code is not correct.",
  short: "Use at least 12 characters.",
  mismatch: "The two passwords do not match.",
};

export default async function ResetVerify({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams;
  return (
    <>
      <h1>Choose your password</h1>
      <p className="muted">If that email address belongs to a Committee account, we have sent it a 6-digit code. It expires in 10 minutes.</p>
      {e && ERR[e] && <div className="alert bad" role="alert">{ERR[e]}</div>}
      <form action={completePasswordReset} className="card" style={{ maxWidth: 480 }}>
        <label htmlFor="code">Code from the email</label>
        <input id="code" name="code" className="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required />
        <label htmlFor="next">New password <span className="hint">At least 12 characters. A short sentence works well.</span></label>
        <input id="next" name="next" type="password" autoComplete="new-password" minLength={12} required />
        <label htmlFor="confirm">Confirm new password</label>
        <input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={12} required />
        <div className="actions"><button className="btn primary" type="submit">Set password</button></div>
      </form>
      <p className="small"><Link href="/admin/reset">Request a new code</Link></p>
    </>
  );
}
