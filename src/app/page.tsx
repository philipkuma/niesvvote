import Link from "next/link";
import { getOrg } from "@/lib/request";
import { currentElection, phases, positions } from "@/lib/elections";
import { publicNotices } from "@/lib/notices";
import { fmtDate, fmtDateTime, fmtRange, tzLabel } from "@/lib/time";

export const dynamic = "force-dynamic";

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
  const nominationsOpen = openNow.some((p) => p.code === "nomination_issuance");
  const votingPhase = ph.find((p) => p.code === "voting");

  return (
    <>
      <section className="masthead" aria-labelledby="election-title">
        <div className="inner">
          <p className="committee">{org.contacts?.committee ?? "Electoral Committee"}</p>
          <h1 id="election-title">{election.title}</h1>
          {election.description && <p className="lede">{election.description}</p>}
          {openNow.length > 0 ? (
            openNow.map((p) => (
              <div className="now" key={p.id}>
                <span className="dot" aria-hidden="true" />
                <span>{p.label.replace(/\s*\(via this portal\)/i, "")} is open</span>
                <small>until {fmtDateTime(p.ends_at, org.time_zone)}</small>
              </div>
            ))
          ) : next ? (
            <div className="now"><span>Next: {next.label}</span><small>from {fmtDateTime(next.starts_at, org.time_zone)}</small></div>
          ) : null}
          <div className="actions">
            {nominationsOpen && <Link className="btn primary" href="/portal">Obtain a nomination form</Link>}
            {guideline && <Link className="btn secondary" href={`/notices/${guideline.id}`}>Read the guidelines</Link>}
          </div>
          {nominationsOpen && (
            <p className="audience">Nomination forms are for Fellows who are financial members.
              {votingPhase?.starts_at ? ` Every financial member can vote online from ${fmtRange(votingPhase.starts_at, votingPhase.ends_at, org.time_zone)}.` : ""}</p>
          )}
        </div>
      </section>

      <div className="home">
        <section aria-labelledby="timetable">
          <h2 id="timetable">Election timetable</h2>
          <ol className="timeline">
            {ph.map((p) => (
              <li key={p.id} className={p.status}>
                <div className="when">{p.starts_at ? fmtRange(p.starts_at, p.ends_at, org.time_zone) : "To be announced"}</div>
                <div className="rail" aria-hidden="true"><i /></div>
                <div className="what">
                  <strong>
                    {p.label}
                    {p.status === "open" && <span className="tag">Open now</span>}
                  </strong>
                  {p.date_note && <div className="note">{p.date_note}</div>}
                </div>
              </li>
            ))}
          </ol>
          <p className="small muted" style={{ marginTop: 16 }}>All times are {tzLabel(org.time_zone)}.</p>
        </section>

        <aside>
          <div className="aside-block">
            <h2>Office{pos.length > 1 ? "s" : ""} to be filled</h2>
            <ul className="plain">
              {pos.map((p) => (
                <li key={p.id}>
                  <strong>{p.title}</strong>{p.is_consequential && <span className="muted"> (consequential office)</span>}
                  {p.description && <p className="small muted" style={{ margin: "4px 0 0" }}>{p.description}</p>}
                </li>
              ))}
            </ul>
          </div>

          <div className="aside-block">
            <h2>Notices</h2>
            {notices.length === 0 ? <p className="muted small">No notices yet.</p> : (
              <ul className="plain">
                {notices.slice(0, 5).map((n) => (
                  <li key={n.id}>
                    <Link href={`/notices/${n.id}`}>{n.title}</Link>
                    <div className="small muted">{fmtDate(n.publish_at ?? n.created_at, org.time_zone)}</div>
                  </li>
                ))}
              </ul>
            )}
            {notices.length > 5 && <p className="small"><Link href="/notices">All notices</Link></p>}
          </div>

          <div className="aside-block safety">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z" /><path d="M9 12l2 2 4-4" />
            </svg>
            <span>This is the only official election portal. Never share your one-time code with anyone, including officials, candidates or agents.</span>
          </div>
        </aside>
      </div>
    </>
  );
}
