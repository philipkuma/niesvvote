"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function AdminNavLinks({ links }: { links: Array<{ href: string; label: string }> }) {
  const path = usePathname();
  return (
    <nav className="admin-nav" aria-label="Committee">
      {links.map((l) => {
        const active = l.href === "/admin" ? path === "/admin" : path.startsWith(l.href);
        return <Link key={l.href} href={l.href} aria-current={active ? "page" : undefined}>{l.label}</Link>;
      })}
    </nav>
  );
}
