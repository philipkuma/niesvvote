import Link from "next/link";
import { getOrg } from "@/lib/request";
import { publicNotices } from "@/lib/notices";
import { fmtDate } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function Notices() {
  const org = await getOrg();
  const notices = await publicNotices(org.id);
  return (
    <>
      <h1>Notices and guidelines</h1>
      {notices.length === 0 && <p className="muted">No notices have been published.</p>}
      {notices.map((n) => (
        <div className="card" key={n.id}>
          <Link href={`/notices/${n.id}`}><strong>{n.title}</strong></Link>
          <p className="small muted">{n.kind === "guideline" ? "Guidelines" : "Notice"} · Published {fmtDate(n.publish_at ?? n.created_at, org.time_zone)}{n.version > 1 ? ` · Version ${n.version}` : ""}</p>
        </div>
      ))}
    </>
  );
}
