import Link from "next/link";
import { startPasswordReset } from "../actions";

export const dynamic = "force-dynamic";

const ERR: Record<string, string> = {
  rate_limited: "Too many codes have been requested. Wait 15 minutes and try again.",
  expired: "That code has expired. Request a new one.",
  locked: "Too many incorrect codes. Request a new one.",
};

export default async function Reset({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams;
  return (
    <>
      <h1>Set or reset your password</h1>
      <p className="muted">For Electoral Committee members. Use this the first time you sign in, or if you have forgotten your password.</p>
      {e && ERR[e] && <div className="alert bad" role="alert">{ERR[e]}</div>}
      <form action={startPasswordReset} className="card" style={{ maxWidth: 480 }}>
        <label htmlFor="email">Your Committee email address</label>
        <input id="email" name="email" type="email" autoComplete="username" required />
        <div className="actions"><button className="btn primary" type="submit">Email me a code</button></div>
      </form>
      <p className="small"><Link href="/admin/login">Back to sign-in</Link></p>
    </>
  );
}
