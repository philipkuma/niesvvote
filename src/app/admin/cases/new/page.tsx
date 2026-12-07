import Link from "next/link";
import { sql } from "@/lib/db";
import { getOrg, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { currentElection } from "@/lib/elections";
import { toLocalInput } from "@/lib/time";
import { FileField } from "@/components/FileField";
import { logCaseAction } from "@/app/admin/screening/actions";

export const dynamic = "force-dynamic";

export default async function NewCase({ searchParams }: { searchParams: Promise<{ e?: string; against?: string }> }) {
  const { e: err, against } = await searchParams;
  const org = await getOrg();
  const u = await requireStaff("election_admin", "reviewer", "returning_officer");
  const e = await currentElection(org.id);
  if (!e) return null;
  const forms = await sql<{ id: string; serial_no: string; name: string }[]>`
    select f.id, f.serial_no, concat_ws(' ', m.title, nullif(m.first_name, '-'), m.last_name) as name from nomination_forms f join members m on m.id = f.member_id
    where f.election_id = ${e.id} and f.state in ('submitted','withdrawn') order by m.last_name`;
  const claims = await sql<{ id: string; case_no: string; subject: string }[]>`select id, case_no, subject from cases where election_id = ${e.id} and kind = 'claim' order by received_at`;
  return (
    <>
      <AdminNav user={u} />
      <p className="small"><Link href="/admin/cases">Claims and counterclaims</Link></p>
      <h1>Log a claim or counterclaim</h1>
      {err && <div className="alert bad" role="alert">{err}</div>}
      <form action={logCaseAction} encType="multipart/form-data" className="card">
        <div className="grid two">
          <div><label htmlFor="kind">Type</label><select id="kind" name="kind" required><option value="claim">Claim</option><option value="counterclaim">Counterclaim</option></select></div>
          <div><label htmlFor="related_case_id">Answers claim <span className="hint">Counterclaims only</span></label>
            <select id="related_case_id" name="related_case_id" defaultValue=""><option value="">–</option>{claims.map((c) => <option key={c.id} value={c.id}>{c.case_no}: {c.subject}</option>)}</select></div>
          <div><label htmlFor="received_via">Received by</label><select id="received_via" name="received_via" required><option value="email">Email</option><option value="letter">Letter</option></select></div>
          <div><label htmlFor="received_at">Received at <span className="hint">The time on the email, West Africa Time</span></label>
            <input id="received_at" name="received_at" type="datetime-local" required defaultValue={toLocalInput(new Date(), org.time_zone)} /></div>
          <div><label htmlFor="claimant_name">From (name)</label><input id="claimant_name" name="claimant_name" type="text" required maxLength={200} /></div>
          <div><label htmlFor="claimant_no">Their membership number <span className="hint">If a member</span></label><input id="claimant_no" name="claimant_no" type="text" maxLength={30} autoComplete="off" /></div>
          <div><label htmlFor="claimant_contact">Their email or phone</label><input id="claimant_contact" name="claimant_contact" type="text" maxLength={200} /></div>
          <div><label htmlFor="nomination_form_id">Concerning candidate</label>
            <select id="nomination_form_id" name="nomination_form_id" defaultValue={against ?? ""}><option value="">Not about one candidate</option>{forms.map((f) => <option key={f.id} value={f.id}>{f.name} ({f.serial_no})</option>)}</select></div>
        </div>
        <label htmlFor="subject">Subject</label><input id="subject" name="subject" type="text" required maxLength={200} />
        <label htmlFor="summary">Summary of the claim</label><textarea id="summary" name="summary" required maxLength={5000} />
        <label htmlFor="file">The email as received <span className="hint">Print or save it as PDF; up to 4 MB. More documents can be added after logging.</span></label>
        <FileField id="file" name="file" accept="application/pdf,image/jpeg,image/png" maxMb={4} label="The email as received" />
        <input type="hidden" name="file_label" value="Email as received" />
        <div className="actions"><button className="btn primary" type="submit">Log case</button></div>
      </form>
    </>
  );
}
