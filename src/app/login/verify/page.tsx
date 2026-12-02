import Link from "next/link";
import { getOrg } from "@/lib/request";
import { resendMemberCode, verifyMemberLogin } from "../actions";
import { ResendButton } from "@/components/ResendButton";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  invalid: "That code is not correct. Check it and try again.",
  rate_limited: "You have requested several codes in a short time. Wait 15 minutes, then try again.",
  delivery_failed: "We could not send a new code just now. Try again in a few minutes.",
  no_channel: "Your membership record has no email address or phone number. Contact the Electoral Committee.",
};

export default async function Verify({ searchParams }: { searchParams: Promise<{ to?: string; c?: string; e?: string; resent?: string }> }) {
  const { to, c, e, resent } = await searchParams;
  const org = await getOrg();
  const where = c === "sms" ? "by text message to" : "by email to";
  return (
    <>
      <div className="page-head">
        <h1>Enter your code</h1>
        {to && <p className="lede">We sent a 6-digit code {where} <strong>{to}</strong>. It expires in 10 minutes.</p>}
      </div>
      {resent && !e && <div className="alert ok" role="status">A new code is on its way. Use the newest code; earlier codes no longer work.</div>}
      {e && ERRORS[e] && <div className="alert bad" role="alert">{ERRORS[e]}</div>}
      <form action={verifyMemberLogin} className="card" style={{ maxWidth: 480 }}>
        <input type="hidden" name="to" value={to ?? ""} />
        <label htmlFor="code">One-time code</label>
        <input id="code" name="code" className="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus />
        <div className="actions"><button className="btn primary" type="submit">Sign in</button></div>
      </form>
      <div className="card" style={{ maxWidth: 480 }}>
        <h3>Code not arrived?</h3>
        <p className="small">
          {c !== "sms" && org.email_from ? <>It comes from <strong>{org.email_from}</strong>. Check your spam or junk folder. </> : "Check your messages. "}
          You can request a new code after a minute.
        </p>
        <form action={resendMemberCode} className="actions" style={{ marginTop: 8 }}>
          <input type="hidden" name="to" value={to ?? ""} />
          <ResendButton />
          <Link href="/login" className="small">Use different details</Link>
        </form>
      </div>
      <p className="small muted">Never share this code. Officials, candidates and agents will never ask for it.</p>
    </>
  );
}
