import Link from "next/link";
import { notFound } from "next/navigation";
import { getOrg, hasRole, isOwner, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { memberChanges, memberCodes, memberLastSignIn, memberRecord } from "@/lib/member-admin";
import { formsForMember } from "@/lib/nominations";
import { fmtDate, fmtDateTime } from "@/lib/time";
import { decideFinancial, proposeFinancial, saveContact } from "../actions";

export const dynamic = "force-dynamic";

const OK: Record<string, string> = {
  contact: "Contact details updated. The member can now request a new sign-in code.",
  requested: "Change requested. Another Committee member must approve it before it takes effect.",
  approved: "Change approved and applied.",
  rejected: "Change rejected. The record is unchanged.",
};
const ERR: Record<string, string> = {
  reason: "Give a reason for the change.",
  email: "That email address does not look right.",
  nochange: "Nothing was changed.",
  pending: "A financial-status change for this member is already awaiting approval.",
  self: "You requested this change, so another Committee member must approve it.",
  state: "That change is no longer awaiting approval.",
  missing: "Member not found.",
  cutoff: "The financial-status cut-off has passed. Once the register is frozen, use a register exception on the Voter register page.",
};
const FIELD: Record<string, string> = { email: "Email", phone: "Telephone", is_financial: "Financial status" };
const val = (f: string, v: string | null) => (f === "is_financial" ? (v === "true" ? "Financial" : "Not financial") : v || "(none)");
const DELIVERY: Record<string, string> = { sent: "Sent", logged: "Logged (test mode)", failed: "Failed to send", queued: "Queued" };

export default async function MemberPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; e?: string }> }) {
  const { id } = await params;
  const { ok, e } = await searchParams;
  const org = await getOrg();
  const u = await requireStaff("register_officer", "election_admin", "auditor", "reviewer", "returning_officer");
  const m = await memberRecord(org.id, id);
  if (!m) notFound();
  const [changes, codes, lastSignIn, forms] = await Promise.all([
    memberChanges(org.id, m.id), memberCodes(org.id, m.id), memberLastSignIn(org.id, m.id), formsForMember(org.id, m.id),
  ]);
  const pending = changes.find((c) => c.field === "is_financial" && c.state === "pending");
  const canEdit = hasRole(u, "register_officer", "election_admin");
  const canDecide = hasRole(u, "register_officer", "returning_officer", "election_admin");
  const owner = isOwner(u);
  const name = [m.title, m.last_name.toUpperCase(), m.first_name !== "-" ? m.first_name : ""].filter(Boolean).join(" ");

  return (
    <>
      <AdminNav user={u} />
      <Link className="back" href="/admin/members">Back to members</Link>
      <div className="page-head">
        <h1>{name}</h1>
        <p className="muted">Membership ID {m.membership_no}{m.grade ? `, ${m.grade}` : ""}{m.branch ? `, ${m.branch} branch` : ""}</p>
      </div>
      {ok && OK[ok] && <div className="alert ok" role="status">{OK[ok]}</div>}
      {e && ERR[e] && <div className="alert bad" role="alert">{ERR[e]}</div>}

      <div className="grid two">
        <div className="card">
          <h3>Record</h3>
          <dl className="kv">
            <dt>Email</dt><dd>{m.email ?? <span className="muted">None</span>}</dd>
            <dt>Telephone</dt><dd>{m.phone ?? <span className="muted">None</span>}</dd>
            <dt>Financial</dt><dd>{m.is_financial ? "Yes" : "No"}{m.financial_as_of ? <span className="muted"> (as of {fmtDate(m.financial_as_of, org.time_zone)})</span> : null}</dd>
            <dt>Status</dt><dd>{m.status === "active" ? "Active" : m.status}</dd>
            <dt>Last signed in</dt><dd>{lastSignIn ? fmtDateTime(lastSignIn, org.time_zone) : <span className="muted">Never</span>}</dd>
            <dt>Nomination forms</dt><dd>{forms.length ? forms.map((f) => f.serial_no).join(", ") : <span className="muted">None</span>}</dd>
          </dl>
          {!m.email && !m.phone && <div className="alert warn">This member has no email or telephone, so they cannot sign in.</div>}
        </div>

        <div className="card">
          <h3>Recent sign-in codes</h3>
          {codes.length === 0 ? <p className="muted small">No codes have been requested.</p> : (
            <ul className="plain small">
              {codes.map((c, i) => (
                <li key={i}>
                  <strong>{fmtDateTime(c.created_at, org.time_zone)}</strong>{" "}
                  <span className="muted">{c.purpose === "login" ? "sign-in" : "password reset"} by {c.channel} to {c.destination_hint}</span>
                  <div>
                    <span className={`pill ${c.delivery_status === "failed" ? "rejected" : c.consumed_at ? "verified" : "pending"}`}>
                      {DELIVERY[c.delivery_status] ?? c.delivery_status}
                    </span>{" "}
                    <span className="muted">{c.consumed_at ? "used to sign in" : c.expired ? `not used${c.attempts ? `, ${c.attempts} wrong attempt${c.attempts > 1 ? "s" : ""}` : ""}` : "still valid"}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="small muted">&quot;Sent&quot; means our email provider accepted the message. If a member says it never arrived, ask them to check spam, then confirm the address above.</p>
        </div>
      </div>

      {canEdit && (
        <>
          <h2>Correct contact details</h2>
          <form action={saveContact} className="card">
            <input type="hidden" name="member_id" value={m.id} />
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" defaultValue={m.email ?? ""} />
            <label htmlFor="phone">Telephone <span className="hint">Saved exactly as written. Include the country code, for example +2348031234567.</span></label>
            <input id="phone" name="phone" type="tel" defaultValue={m.phone ?? ""} />
            <label htmlFor="reason">Reason for the change <span className="hint">For example: &quot;Member emailed the Committee on 2 Dec from their new address.&quot;</span></label>
            <input id="reason" name="reason" type="text" required maxLength={300} />
            <div className="actions"><button className="btn primary" type="submit">Save contact details</button></div>
          </form>
        </>
      )}

      <h2>Financial status</h2>
      <div className="card" style={{ maxWidth: 560 }}>
        {pending ? (
          <>
            <p><strong>Awaiting approval:</strong> change to {val("is_financial", pending.new_value)}, requested by {pending.requester ?? "a Committee member"} on {fmtDateTime(pending.created_at, org.time_zone)}.</p>
            <p className="small muted">Reason: {pending.reason}</p>
            {canDecide && (pending.requested_by !== u.id || owner) ? (
              <form action={decideFinancial} className="actions">
                <input type="hidden" name="member_id" value={m.id} /><input type="hidden" name="change_id" value={pending.id} />
                <button className="btn primary" name="decision" value="approve" type="submit">Approve change</button>
                <button className="btn danger" name="decision" value="reject" type="submit">Reject</button>
              </form>
            ) : <p className="small muted">Another Committee member must approve this change.</p>}
          </>
        ) : canEdit ? (
          <form action={proposeFinancial}>
            <input type="hidden" name="member_id" value={m.id} />
            <input type="hidden" name="to" value={m.is_financial ? "false" : "true"} />
            <p>This member is currently <strong>{m.is_financial ? "financial" : "not financial"}</strong>. {owner ? "As the owner, your change applies at once and is recorded in the audit log." : "A change needs a second Committee member to approve it."}</p>
            <label htmlFor="freason">Reason</label>
            <input id="freason" name="reason" type="text" required maxLength={300} placeholder={m.is_financial ? "For example: removed from the financial list of 2 Dec" : "For example: dues receipt seen on 2 Dec"} />
            <div className="actions"><button className="btn secondary" type="submit">{owner ? "Change" : "Request change"} to {m.is_financial ? "not financial" : "financial"}</button></div>
          </form>
        ) : <p>This member is currently <strong>{m.is_financial ? "financial" : "not financial"}</strong>.</p>}
      </div>

      <h2>Change history</h2>
      {changes.length === 0 ? <p className="muted">No changes recorded.</p> : (
        <div className="tablewrap"><table>
          <thead><tr><th>When</th><th>Change</th><th>Reason</th><th>By</th><th>Status</th></tr></thead>
          <tbody>
            {changes.map((c) => (
              <tr key={c.id}>
                <td className="small">{fmtDateTime(c.created_at, org.time_zone)}</td>
                <td className="small">{FIELD[c.field] ?? c.field}: {val(c.field, c.old_value)} to {val(c.field, c.new_value)}</td>
                <td className="small">{c.reason}</td>
                <td className="small">{c.requester ?? "Member list upload"}{c.approver && c.approver !== c.requester ? `, approved by ${c.approver}` : ""}</td>
                <td><span className={`pill ${c.state === "approved" ? "verified" : c.state}`}>{c.state === "approved" ? "Applied" : c.state === "pending" ? "Awaiting approval" : "Rejected"}</span></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </>
  );
}
