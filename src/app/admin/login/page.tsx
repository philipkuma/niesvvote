import Link from "next/link";
import { redirect } from "next/navigation";
import { currentStaff } from "@/lib/request";
import { staffLogin } from "../actions";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  bad: "Email or password is not correct.",
  rate_limited: "Too many codes requested. Wait 15 minutes.",
  no_channel: "Your account has no email address for the second factor.",
  delivery_failed: "We could not send your code. Try again shortly.",
  expired: "Your code expired. Sign in again.",
  locked: "Too many incorrect codes. Sign in again.",
};

export default async function AdminLogin({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  if (await currentStaff()) redirect("/admin");
  const { e, ok } = await searchParams;
  return (
    <>
      <h1>Committee sign-in</h1>
      <p className="muted">For Electoral Committee members and authorised administrators only.</p>
      {ok === "reset" && <div className="alert ok" role="status">Your password has been set. Sign in with it now.</div>}
      {e && ERRORS[e] && <div className="alert bad" role="alert">{ERRORS[e]}</div>}
      <form action={staffLogin} className="card" style={{ maxWidth: 480 }}>
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="username" required />
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
        <div className="actions"><button className="btn primary" type="submit">Continue</button></div>
      </form>
      <p className="small">First time here, or forgotten your password? <Link href="/admin/reset">Set or reset your password</Link>.</p>
    </>
  );
}
