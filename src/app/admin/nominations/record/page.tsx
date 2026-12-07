import Link from "next/link";
import { getOrg, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { currentElection, positions } from "@/lib/elections";
import { NOMINATION_FILE_MB } from "@/lib/submission";
import { FileField } from "@/components/FileField";
import { toLocalInput } from "@/lib/time";
import { recordEmailAction } from "@/app/admin/screening/actions";

export const dynamic = "force-dynamic";

export default async function RecordEmailNomination({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e: err } = await searchParams;
  const org = await getOrg();
  const u = await requireStaff("election_admin", "reviewer");
  const e = await currentElection(org.id);
  if (!e) return null;
  const pos = await positions(org.id, e.id);
  return (
    <>
      <AdminNav user={u} />
      <p className="small"><Link href="/admin/screening">Screening</Link></p>
      <h1>Record a nomination received by email</h1>
      <p className="lede">For a completed, signed nomination form that reached the Committee by email instead of through the portal.</p>
      {err && <div className="alert bad" role="alert" style={{ whiteSpace: "pre-wrap" }}>{err}</div>}
      <form action={recordEmailAction} encType="multipart/form-data" className="card">
        <div className="grid two">
          <div><label htmlFor="member_no">Candidate&rsquo;s membership number</label><input id="member_no" name="member_no" type="text" required autoComplete="off" /></div>
          <div><label htmlFor="position_id">Office</label>
            <select id="position_id" name="position_id" required>{pos.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></div>
        </div>
        <label htmlFor="received_at">When the email was received <span className="hint">The time on the email, West Africa Time</span></label>
        <input id="received_at" name="received_at" type="datetime-local" required defaultValue={toLocalInput(new Date(), org.time_zone)} style={{ maxWidth: 260 }} />
        <div className="grid three">
          <div><label htmlFor="sponsor_no">Sponsor&rsquo;s membership number</label><input id="sponsor_no" name="sponsor_no" type="text" required autoComplete="off" /></div>
          <div><label htmlFor="cosponsor_no">Co-sponsor&rsquo;s membership number</label><input id="cosponsor_no" name="cosponsor_no" type="text" required autoComplete="off" /></div>
          <div><label htmlFor="agent_no">Agent&rsquo;s membership number</label><input id="agent_no" name="agent_no" type="text" required autoComplete="off" /></div>
        </div>
        <label htmlFor="file_signed_form">The signed nomination form from the email <span className="hint">All pages in one PDF, JPG or PNG, up to {NOMINATION_FILE_MB} MB. Add the photographs and affidavit on the next page.</span></label>
        <FileField id="file_signed_form" name="file_signed_form" accept="application/pdf,image/jpeg,image/png" maxMb={NOMINATION_FILE_MB} label="Signed nomination form" />
        <label className="check" style={{ marginTop: 20 }}><input type="checkbox" name="ack" /> Record it even if the portal finds problems (for example a sponsor who is not a Fellow, or receipt after the closing date). The problems are kept with the record for screening.</label>
        <div className="actions"><button className="btn primary" type="submit">Record nomination</button></div>
        <p className="small muted">The nomination is recorded as submitted at the time the email was received. Sponsors are not asked to confirm online; check their signatures on the form when screening.</p>
      </form>
    </>
  );
}
