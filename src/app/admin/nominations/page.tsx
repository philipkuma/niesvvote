import { sql } from "@/lib/db";
import { getOrg, requireStaff } from "@/lib/request";
import { AdminNav } from "@/components/AdminNav";
import { fmtDateTime } from "@/lib/time";
import { issuanceRows } from "@/lib/issuance";

export const dynamic = "force-dynamic";

export default async function Issuance() {
  const org = await getOrg();
  const u = await requireStaff("election_admin", "reviewer", "auditor", "fee_verifier");
  const rows = await issuanceRows(org.id);
  return (
    <>
      <h1>Nomination form issuance register</h1>
      <AdminNav user={u} />
      <p><a className="btn secondary small" href="/api/admin/nominations.csv">Download CSV</a></p>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Serial</th><th>Member</th><th>Office</th><th>Method</th><th>Status</th><th>Issued</th><th>PDF downloads</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="muted">No forms issued yet.</td></tr>}
            {rows.map((r) => (
              <tr key={r.serial_no}>
                <td className="mono">{r.serial_no}</td>
                <td>{r.member_name}<div className="small muted">{r.membership_no} · {r.grade ?? "-"} · {r.branch ?? "-"}</div></td>
                <td>{r.position}</td>
                <td>{r.mode === "online" ? "Online" : "Download"}</td>
                <td><span className={`pill ${r.state}`}>{r.state.replace("_", " ")}</span></td>
                <td className="small">{r.issued_at ? fmtDateTime(r.issued_at, org.time_zone) : "-"}</td>
                <td>{r.downloaded_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
