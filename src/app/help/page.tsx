import { getOrg } from "@/lib/request";
import { publicNotices } from "@/lib/notices";
import { RichText } from "@/components/RichText";

export const dynamic = "force-dynamic";

export default async function Help() {
  const org = await getOrg();
  const faqs = (await publicNotices(org.id, ["faq"])).sort((a, b) => a.sort_order - b.sort_order);
  return (
    <>
      <h1>Help and frequently asked questions</h1>
      {faqs.length === 0 && <p className="muted">Help content will appear here once the Electoral Committee publishes it.</p>}
      {faqs.map((f) => (
        <details className="card" key={f.id}>
          <summary><strong>{f.title}</strong></summary>
          <RichText text={f.body} />
        </details>
      ))}
      <h2>Contact the Electoral Committee</h2>
      <div className="card">
        {org.contacts?.email ? <p>Email: <a href={`mailto:${org.contacts.email}`}>{org.contacts.email}</a></p> : <p className="muted">Contact details to be announced.</p>}
        {org.contacts?.phone && <p>Phone: {org.contacts.phone}</p>}
        <p className="small muted">Officials will never ask for your one-time code.</p>
      </div>
    </>
  );
}
