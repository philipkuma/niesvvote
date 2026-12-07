import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "@/lib/db";
import { getOrg, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { electionById } from "@/lib/elections";
import type { MemberLite, NominationForm } from "@/lib/nominations";
import { currentFiles, endorsementsForForm, fileSpecs, ROLE_LABEL } from "@/lib/submission";
import { fmtDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";

const STATE: Record<string, string> = {
  awaiting_fee: "Awaiting fee", issued: "Issued", draft: "Draft", awaiting_sponsors: "With sponsors", submitted: "Submitted", withdrawn: "Withdrawn", void: "Void",
};
const ESTATE: Record<string, string> = { pending: "Waiting", confirmed: "Confirmed", declined: "Declined", cancelled: "Cancelled" };

export default async function NominationDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const org = await getOrg();
  const u = await requireStaff("election_admin", "reviewer", "auditor", "returning_officer");
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [f] = await sql<(NominationForm & { position: string })[]>`
    select f.*, p.title as position from nomination_forms f join positions p on p.id = f.position_id where f.id = ${id} and f.organisation_id = ${org.id}`;
  if (!f) notFound();
  const [m] = await sql<MemberLite[]>`select id, membership_no, first_name, last_name, other_names, title, email, phone, grade, branch, is_financial, status from members where id = ${f.member_id}`;
  const e = (await electionById(org.id, f.election_id))!;
  const [files, ends, events] = await Promise.all([
    currentFiles(f.id), endorsementsForForm(f.id),
    sql<{ action: string; occurred_at: Date; actor_type: string; reason: string | null }[]>`
      select action, occurred_at, actor_type, reason from audit_events where target_type = 'nomination_form' and target_id = ${f.id} order by seq`,
  ]);
  const specs = fileSpecs(e, f.mode);
  const data = (f.locked_data ?? f.draft_data) as Record<string, unknown>;
  const val = (v: unknown) => (v === true ? "Yes" : v === false ? "No" : String(v ?? "").trim() || "–");

  return (
    <>
      <AdminNav user={u} />
      <p className="small"><Link href="/admin/nominations">Nominations</Link></p>
      <h1>{[m.title, m.first_name !== "-" ? m.first_name : null, m.last_name].filter(Boolean).join(" ")}</h1>
      <p className="lede">Form <span className="mono">{f.serial_no}</span> · {f.position} · <span className={`pill ${f.state}`}>{STATE[f.state]}</span></p>

      <div className="card">
        <dl className="kv">
          <dt>Membership</dt><dd>{m.membership_no} · {m.grade ?? "-"} · {m.is_financial ? "financial" : "not financial"} · {m.branch ?? "-"}</dd>
          <dt>Method</dt><dd>{f.mode === "online" ? "Completed online" : "Printed form, signed scan uploaded"}</dd>
          <dt>Issued</dt><dd>{f.issued_at ? fmtDateTime(f.issued_at, org.time_zone) : "-"}</dd>
          <dt>Sent to sponsors</dt><dd>{f.sent_for_confirmation_at ? fmtDateTime(f.sent_for_confirmation_at, org.time_zone) : "-"}</dd>
          <dt>Submitted</dt><dd>{f.submitted_at ? fmtDateTime(f.submitted_at, org.time_zone) : "-"}</dd>
          {f.submission_hash && <><dt>Reference</dt><dd className="mono" title={f.submission_hash}>{f.submission_hash.slice(0, 16).toUpperCase()}</dd></>}
        </dl>
      </div>

      <h2>Sponsors</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>Role</th><th>Member</th><th>Status</th><th>Requested</th><th>Responded</th></tr></thead>
        <tbody>
          {ends.length === 0 && <tr><td colSpan={5} className="muted">Not yet sent to sponsors.</td></tr>}
          {ends.map((x) => (
            <tr key={x.id}>
              <td>{ROLE_LABEL[x.role]}</td>
              <td>{x.name}<div className="small muted">{x.membership_no}</div></td>
              <td><span className={`pill ${x.state}`}>{ESTATE[x.state]}</span>{x.decline_reason && <div className="small">&ldquo;{x.decline_reason}&rdquo;</div>}</td>
              <td className="small">{fmtDateTime(x.requested_at, org.time_zone)}</td>
              <td className="small">{x.decided_at ? fmtDateTime(x.decided_at, org.time_zone) : "–"}</td>
            </tr>))}
        </tbody>
      </table></div>

      <h2>Documents</h2>
      <div className="card"><ul className="doclist">
        {specs.map((s) => {
          const file = files.find((x) => x.kind === s.key);
          return (
            <li key={s.key}><div><strong>{s.label}</strong>{!s.required && <span className="muted"> (if applicable)</span>}</div>
              <div className="small">{file ? <><a href={`/api/nominations/${f.id}/files/${file.id}`}>Open</a> · {fmtDateTime(file.uploaded_at, org.time_zone)} · <span className="mono" title={file.sha256}>{file.sha256.slice(0, 10)}</span></> : <span className="muted">Not uploaded</span>}</div>
            </li>);
        })}
      </ul></div>

      <h2>Answers{f.locked_data ? " (as sent to sponsors)" : " (draft)"}</h2>
      {e.nomination_form.sections.filter((s) => s.fields.length).map((s) => (
        <div className="card" key={s.key}>
          <h3 style={{ marginTop: 0 }}>{s.title}</h3>
          <dl className="answers">{s.fields.map((x) => <div key={x.key}><dt>{x.label}</dt><dd>{val(data[x.key])}</dd></div>)}</dl>
        </div>
      ))}

      <h2>History</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>When</th><th>What</th><th>By</th></tr></thead>
        <tbody>{events.map((ev, i) => (
          <tr key={i}><td className="small">{fmtDateTime(ev.occurred_at, org.time_zone)}</td><td>{ev.action.replace(/^nomination\./, "").replace(/_/g, " ")}{ev.reason ? `: ${ev.reason}` : ""}</td><td className="small">{ev.actor_type}</td></tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
