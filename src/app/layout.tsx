import "@fontsource-variable/public-sans";
import "@fontsource-variable/source-serif-4";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { currentMember, getOrg } from "@/lib/request";
import { memberLogout } from "./login/actions";

export async function generateMetadata(): Promise<Metadata> {
  const org = await getOrg();
  return { title: `${org.short_name} Election Portal`, description: `Official election portal of the ${org.name}`, robots: { index: true } };
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#1f2b66" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const org = await getOrg();
  const member = await currentMember();
  const style = {
    "--brand": org.brand?.primary_colour ?? "#1f2b66",
  } as React.CSSProperties;
  return (
    <html lang="en">
      <body style={style}>
        <a className="skip" href="#main">Skip to content</a>
        <header className="site">
          <div className="inner">
            <Link href="/" className="wordmark">
              {org.brand?.logo_data_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={org.brand.logo_data_url} alt="" width={46} height={36} />
              )}
              <span>
                <strong>{org.short_name} Election Portal</strong>
                <span>{org.name}</span>
              </span>
            </Link>
            <nav aria-label="Main">
              <Link href="/notices">Notices</Link>
              <Link href="/help">Help</Link>
              {member ? (
                <>
                  <Link className="cta" href="/portal">My portal</Link>
                  <form action={memberLogout}><button className="navlink" type="submit">Sign out</button></form>
                </>
              ) : <Link className="cta" href="/login">Member sign-in</Link>}
            </nav>
          </div>
        </header>
        <main id="main">{children}</main>
        <footer className="site">
          <div className="inner">
            <p>{org.contacts?.committee ?? "Electoral Committee"}, {org.name}.</p>
            <p>This is the only official election portal. Officials will never ask for your one-time code.</p>
            {org.contacts?.email && <p>Enquiries: <a href={`mailto:${org.contacts.email}`}>{org.contacts.email}</a></p>}
          </div>
        </footer>
      </body>
    </html>
  );
}
