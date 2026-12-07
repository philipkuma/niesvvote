import { getOrg, hasRole, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { currentElection, issuanceWindow, phases, positions } from "@/lib/elections";
import { fmtDateTime, toLocalInput } from "@/lib/time";
import { addOfficeAction, toggleOfficeAction } from "@/app/admin/screening/actions";

export const dynamic = "force-dynamic";

export default async function Offices({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { e: err, ok } = await searchParams;
  const org = await getOrg();
  const u = await requireStaff("election_admin", "returning_officer", "auditor");
  const e = await currentElection(org.id);
  if (!e) return null;
  const [pos, ph] = await Promise.all([positions(org.id, e.id), phases(org.id, e.id)]);
  const can = hasRole(u, "election_admin");
  return (
    <>
      <AdminNav user={u} />
      <h1>Offices</h1>
      <p className="lede">The offices being contested. If filling an office creates a vacancy (for example a Council member elected 1st Vice President), add the consequential office here with its own nomination dates.</p>
      {ok && <div className="alert ok" role="status">{ok === "added" ? "Office added. Eligible members can now obtain forms for it during its nomination dates." : "Office updated."}</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}
      <div className="tablewrap"><table>
        <thead><tr><th>Office</th><th>Type</th><th>Forms issued</th><th>Status</th>{can && <th></th>}</tr></thead>
        <tbody>{pos.map((p) => {
          const w = issuanceWindow(p, ph);
          return (
            <tr key={p.id}>
              <td>{p.title}{p.description && <div className="small muted">{p.description}</div>}</td>
              <td>{p.is_consequential ? "Consequential" : "Original"}</td>
              <td className="small">{w.opens ? fmtDateTime(w.opens, org.time_zone) : "–"} to {w.closes ? fmtDateTime(w.closes, org.time_zone) : "–"}</td>
              <td><span className={`pill ${p.is_open_for_nomination ? "open" : "closed"}`}>{p.is_open_for_nomination ? "Accepting nominations in its dates" : "Not accepting nominations"}</span></td>
              {can && <td><form action={toggleOfficeAction}><input type="hidden" name="position_id" value={p.id} /><input type="hidden" name="open" value={String(!p.is_open_for_nomination)} />
                <button className="btn secondary small" type="submit">{p.is_open_for_nomination ? "Stop nominations" : "Allow nominations"}</button></form></td>}
            </tr>);
        })}</tbody>
      </table></div>
      {can && (
        <form action={addOfficeAction} className="card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>Add a consequential office</h2>
          <label htmlFor="title">Office</label><input id="title" name="title" type="text" required maxLength={200} placeholder="For example, National Council member (consequential vacancy)" />
          <label htmlFor="description">Who can stand <span className="hint">Shown to members</span></label><textarea id="description" name="description" maxLength={1000} style={{ minHeight: 70 }} />
          <div className="grid two">
            <div><label htmlFor="opens">Nomination forms issued from</label><input id="opens" name="opens" type="datetime-local" required defaultValue={toLocalInput(new Date(), org.time_zone)} /></div>
            <div><label htmlFor="closes">Until</label><input id="closes" name="closes" type="datetime-local" required /></div>
          </div>
          <p className="small muted">Candidates use the same nomination form, sponsor rules and documents as the main office. Announce the new office with a notice.</p>
          <div className="actions"><button className="btn primary" type="submit">Add office</button></div>
        </form>
      )}
    </>
  );
}
