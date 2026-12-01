import Link from "next/link";
import { verifyMemberLogin } from "../actions";

export const dynamic = "force-dynamic";

export default async function Verify({ searchParams }: { searchParams: Promise<{ to?: string; c?: string; e?: string }> }) {
  const { to, c, e } = await searchParams;
  const where = c === "sms" ? "by SMS to" : "by email to";
  return (
    <>
      <h1>Enter your code</h1>
      {to && <p className="lede">We sent a 6-digit code {where} <strong>{to}</strong>. It expires in 10 minutes.</p>}
      {e === "invalid" && <div className="alert bad" role="alert">That code is not correct. Check it and try again.</div>}
      <form action={verifyMemberLogin} className="card" style={{ maxWidth: 480 }}>
        <input type="hidden" name="to" value={to ?? ""} />
        <label htmlFor="code">One-time code</label>
        <input id="code" name="code" className="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus />
        <div className="actions"><button className="btn primary" type="submit">Sign in</button></div>
      </form>
      <p className="small">Did not get it? Check your spam folder, then <Link href="/login">request a new code</Link>.</p>
      <p className="small muted">Never share this code. Officials, candidates and agents will never ask for it.</p>
    </>
  );
}
