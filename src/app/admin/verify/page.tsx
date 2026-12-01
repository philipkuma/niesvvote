import { staffVerify } from "../actions";

export const dynamic = "force-dynamic";

export default async function AdminVerify({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams;
  return (
    <>
      <h1>Enter your code</h1>
      <p className="muted">We emailed a 6-digit code to your account address. It expires in 10 minutes.</p>
      {e === "invalid" && <div className="alert bad" role="alert">That code is not correct.</div>}
      <form action={staffVerify} className="card" style={{ maxWidth: 480 }}>
        <label htmlFor="code">One-time code</label>
        <input id="code" name="code" className="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required autoFocus />
        <div className="actions"><button className="btn primary" type="submit">Sign in</button></div>
      </form>
    </>
  );
}
