import Link from "next/link";
import { getOrg } from "@/lib/request";
import { currentElection, phases, positions } from "@/lib/elections";
import { publicNotices } from "@/lib/notices";
import { fmtDate, fmtDateTime, tzLabel } from "@/lib/time";

export const dynamic = "force-dynamic";

const STATUS_LABEL = { open: "Open now", upcoming: "Upcoming", closed: "Closed", tbc: "Date to be announced" } as const;

export default async function Home() {
  const org = await getOrg();
  const election = await currentElection(org.id);
  const notices = await publicNotices(org.id);
  if (!election) {
    return <><h1>{org.name}</h1><p className="lede">There is no election in progress.</p></>;
  }
  const ph = await phases(org.id, election.id);
  const pos = await positions(org.id, election.id);
  const openNow = ph.filter((p) => p.status === "open");
  const next = ph.find((p) => p.status === "upcoming");
  const guideline = notices.find((n) => n.kind === "guideline");

  return (
    <>
      <h1>{election.title}</h1>
      {election.description && <p className="lede">{election.description}</p>}

      <div className="card">
        {openNow.length > 0 ? (
          <>
            <p><strong>Now open:</strong></p>
            <ul>{openNow.map((p) => <li key={p.id}>{p.label}, until {fmtDateTime(p.ends_at, org.time_zone)}</li>)}</ul>
          </>
        ) : next ? (
          <p><strong>Next:</strong> {next.label}, from {fmtDateTime(next.starts_at, org.time_zone)}.</p>
        ) : null}
        <p className="small muted">All times are {tzLabel(org.time_zone)}.</p>
        <div className="actions">
          <Link className="btn primary" href="/portal">Obtain a nomination form</Link>
          {guideline && <Link className="btn secondary" href={`/notices/${guideline.id}`}>Read the guidelines</Link>}
        </div>
      </div>

      <h2>Office{pos.length > 1 ? "s" : ""} to be filled</h2>
      {pos.map((p) => (
        <div className="card" key={p.id}>
          <strong>{p.title}</strong>{p.is_consequential && <span className="muted"> (consequential office)</span>}
          {p.description && <p className="small muted">{p.description}</p>}
        </div>
      ))}

      <h2>Election timetable</h2>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Activity</th><th>Start</th><th>Finish</th><th>Status</th></tr></thead>
          <tbody>
            {ph.map((p) => (
              <tr key={p.id}>
                <td>
                  {p.label}
                  {p.date_note && <div className="timeline-note">{p.date_note}</div>}
                </td>
                <td>{fmtDate(p.starts_at, org.time_zone)}</td>
                <td>{fmtDate(p.ends_at, org.time_zone)}</td>
                <td><span className={`pill ${p.status}`}>{STATUS_LABEL[p.status]}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Latest notices</h2>
      {notices.length === 0 && <p className="muted">No notices yet.</p>}
      {notices.slice(0, 5).map((n) => (
        <div className="card" key={n.id}>
          <Link href={`/notices/${n.id}`}><strong>{n.title}</strong></Link>
          <p className="small muted">Published {fmtDate(n.publish_at ?? n.created_at, org.time_zone)}{n.pinned ? " · Pinned" : ""}</p>
        </div>
      ))}
      {notices.length > 5 && <p><Link href="/notices">All notices</Link></p>}

      <div className="alert warn">
        <strong>Stay safe.</strong> This is the only official election portal. Never share your one-time code with anyone, including
        officials, candidates or agents.
      </div>
    </>
  );
}
