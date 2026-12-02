import { getOrg } from "@/lib/request";
import { publicNotices } from "@/lib/notices";
import { RichText } from "@/components/RichText";

export const dynamic = "force-dynamic";

// FAQs are grouped by their sort order: 10s, 20s, 30s, 40s.
const GROUPS = [
  { from: 0, to: 19, title: "Signing in" },
  { from: 20, to: 29, title: "Nominations" },
  { from: 30, to: 39, title: "Campaign and voting" },
  { from: 40, to: 999, title: "About this portal" },
];

export default async function Help() {
  const org = await getOrg();
  const faqs = (await publicNotices(org.id, ["faq"])).sort((a, b) => a.sort_order - b.sort_order);
  const groups = GROUPS.map((g) => ({ ...g, items: faqs.filter((f) => f.sort_order >= g.from && f.sort_order <= g.to) })).filter((g) => g.items.length);
  return (
    <>
      <div className="page-head">
        <h1>Help</h1>
        <p className="lede">Answers to common questions about signing in, nominations and voting. If you cannot find what you need, contact the Electoral Committee.</p>
      </div>
      {groups.length > 0 && (
        <nav aria-label="Help topics" className="actions" style={{ marginTop: 0, marginBottom: 8 }}>
          {groups.map((g) => <a key={g.title} className="btn small secondary" href={`#${g.title.toLowerCase().replace(/\s+/g, "-")}`}>{g.title}</a>)}
        </nav>
      )}
      {groups.map((g) => (
        <section key={g.title} id={g.title.toLowerCase().replace(/\s+/g, "-")} aria-labelledby={`h-${g.from}`}>
          <h2 id={`h-${g.from}`}>{g.title}</h2>
          {g.items.map((f) => (
            <details className="card" key={f.id}>
              <summary>{f.title}</summary>
              <div className="prose"><RichText text={f.body} /></div>
            </details>
          ))}
        </section>
      ))}
      <h2>Contact the Electoral Committee</h2>
      <div className="card">
        {org.contacts?.email ? <p>Email <a href={`mailto:${org.contacts.email}`}>{org.contacts.email}</a> with your full name and membership ID.</p> : <p className="muted">Contact details to be announced.</p>}
        {org.contacts?.phone && <p>Phone: {org.contacts.phone}</p>}
        <p className="small muted">Officials will never ask for your one-time code.</p>
      </div>
    </>
  );
}
