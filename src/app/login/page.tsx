import { redirect } from "next/navigation";
import { currentMember, getOrg, safeNext } from "@/lib/request";
import { startMemberLogin } from "./actions";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  missing: "Enter your membership number and surname.",
  nomatch: "We could not match those details to an active membership record. Check your membership number and surname as they appear on your record, or contact the Electoral Committee.",
  rate_limited: "Too many codes have been requested. Wait 15 minutes and try again.",
  slow: "Too many unsuccessful attempts from this network. Wait 15 minutes and try again.",
  no_channel: "Your membership record has no email address or phone number we can send a code to. Contact the Electoral Committee to update your record.",
  delivery_failed: "We could not send your code just now. Try again in a few minutes. If it keeps failing, contact the Electoral Committee.",
  expired: "Your code has expired. Request a new one.",
  locked: "Too many incorrect codes were entered. Request a new code.",
  invalid: "That sign-in attempt is no longer valid. Start again.",
  session: "Your session ended after a period of inactivity. Sign in again to continue where you left off.",
};

export default async function Login({ searchParams }: { searchParams: Promise<{ e?: string; next?: string }> }) {
  const { e, next } = await searchParams;
  if (await currentMember()) redirect(safeNext(next) ?? "/portal");
  const org = await getOrg();
  return (
    <>
      <h1>Member sign-in</h1>
      <p className="lede">Sign in with your {org.short_name} membership number and surname. We will send a one-time code to the contact details on your membership record.</p>
      {e && ERRORS[e] && <div className={`alert ${e === "session" ? "info" : "bad"}`} role="alert">{ERRORS[e]}</div>}
      <form action={startMemberLogin} className="card" style={{ maxWidth: 480 }}>
        {safeNext(next) && <input type="hidden" name="next" value={safeNext(next)!} />}
        <label htmlFor="membership_no">Membership number</label>
        <input id="membership_no" name="membership_no" type="text" autoComplete="username" required maxLength={40} />
        <label htmlFor="surname">Surname</label>
        <input id="surname" name="surname" type="text" autoComplete="family-name" required maxLength={80} />
        <div className="actions"><button className="btn primary" type="submit">Send my code</button></div>
      </form>
      <p className="small muted">Your contact details come from the official membership record. If they are wrong, contact the Electoral Committee. Changes need Committee approval.</p>
    </>
  );
}
