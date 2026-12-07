import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentMember, getOrg } from "@/lib/request";
import { currentElection, phases } from "@/lib/elections";
import { publishedRegister } from "@/lib/register";
import { fmtDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";

/** The voter register as configured: members only (default) or public. Name, membership number and branch only. */
export default async function VoterRegister({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const { q = "", page = "1" } = await searchParams;
  const org = await getOrg();
  const e = await currentElection(org.id);
  if (!e) notFound();
  const mode = e.register_publication ?? "members";
  const m = await currentMember();
  if (mode === "self_check") redirect(m ? "/portal" : "/login?next=/portal");
  if (mode === "members" && !m) redirect("/login?next=/register");
  const ph = (await phases(org.id, e.id)).find((p) => p.code === "register_publication");
  if (ph?.starts_at && new Date() < ph.starts_at) {
    return (<><h1>Voter register</h1><div className="card"><p style={{ margin: 0 }}>The voter register will be published on {fmtDateTime(ph.starts_at, org.time_zone)}.
      {m && <> Meanwhile you can check your own status on <Link href="/portal">your portal</Link>.</>}</p></div></>);
  }
  const p = Math.max(1, Math.min(1000, Number(page) || 1));
  const reg = await publishedRegister(org.id, e.id, q.slice(0, 80), p);
  const pages = Math.max(1, Math.ceil(reg.total / 100));
  const href = (n: number) => `/register?${new URLSearchParams({ ...(q ? { q } : {}), page: String(n) })}`;
  return (
    <>
      <h1>Voter register</h1>
      <p className="lede">{reg.frozen ? `Final register, frozen ${fmtDateTime(reg.frozenAt, org.time_zone)}.` : "Provisional register: active members who are financial. It may change until it is frozen."}</p>
      {!reg.frozen && <div className="alert info">If you believe you should be on this register, or your details are wrong, write to the Electoral Committee at {org.contacts.email ?? "its email address"} with your membership ID before the register is frozen.</div>}
      <form method="get" className="card" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div style={{ flex: "1 1 260px" }}><label htmlFor="q">Search by name or membership ID</label><input id="q" name="q" type="search" defaultValue={q} maxLength={80} /></div>
        <button className="btn secondary" type="submit">Search</button>
      </form>
      <p className="small muted">{reg.total.toLocaleString("en-NG")} {q ? "matching " : ""}voter{reg.total === 1 ? "" : "s"}{pages > 1 ? `, page ${p} of ${pages}` : ""}.</p>
      <div className="tablewrap"><table>
        <thead><tr><th>Membership ID</th><th>Name</th><th>Branch</th></tr></thead>
        <tbody>
          {reg.rows.length === 0 && <tr><td colSpan={3} className="muted">No match.</td></tr>}
          {reg.rows.map((r) => <tr key={r.membership_no}><td className="mono">{r.membership_no}</td><td>{r.full_name}</td><td>{r.branch ?? "–"}</td></tr>)}
        </tbody>
      </table></div>
      {pages > 1 && (
        <div className="actions">
          {p > 1 && <Link className="btn secondary small" href={href(p - 1)}>Previous</Link>}
          {p < pages && <Link className="btn secondary small" href={href(p + 1)}>Next</Link>}
        </div>
      )}
    </>
  );
}
