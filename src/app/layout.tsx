import "./globals.css";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { currentMember, getOrg } from "@/lib/request";

export async function generateMetadata(): Promise<Metadata> {
  const org = await getOrg();
  return { title: `${org.short_name} Election Portal`, description: `Official election portal of the ${org.name}`, robots: { index: true } };
}

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const org = await getOrg();
  const member = await currentMember();
  const style = {
    "--brand": org.brand?.primary_colour ?? "#1f2b66",
    "--accent": org.brand?.accent_colour ?? "#c9a227",
  } as React.CSSProperties;
  return (
    <html lang="en">
      <body style={style}>
        <a className="skip" href="#main">Skip to content</a>
        <header className="site">
          <div className="inner">
            <Link href="/" className="org" style={{ display: "flex", gap: 10, alignItems: "center" }}>
              {org.brand?.logo_data_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={org.brand.logo_data_url} alt="" width={44} height={34} style={{ background: "#fff", borderRadius: 6, padding: 2 }} />
              )}
              <span>
              {org.short_name} Election Portal
              <small>{org.name}</small>
              </span>
            </Link>
            <nav aria-label="Main">
              <Link href="/">Home</Link>
              <Link href="/notices">Notices</Link>
              <Link href="/help">Help</Link>
              {member ? <Link href="/portal">My portal</Link> : <Link href="/login">Member sign-in</Link>}
            </nav>
          </div>
          <div className="band" />
        </header>
        <main id="main">{children}</main>
        <footer className="site">
          <p>
            Official portal of the {org.contacts?.committee ?? "Electoral Committee"}, {org.name}. This is the only official
            election website. Officials will never ask for your one-time code.
          </p>
          {org.contacts?.email && <p>Enquiries: <a href={`mailto:${org.contacts.email}`}>{org.contacts.email}</a></p>}
        </footer>
      </body>
    </html>
  );
}
