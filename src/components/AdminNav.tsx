import type { Staff } from "@/lib/request";
import { getOrg } from "@/lib/request";
import { currentElection } from "@/lib/elections";
import { staffLogout } from "@/app/admin/actions";
import { AdminNavLinks } from "./AdminNavLinks";

const ROLE_NAMES: Record<string, string> = {
  org_owner: "Owner", election_admin: "Election administrator", reviewer: "Reviewer", register_officer: "Register officer",
  returning_officer: "Returning officer", auditor: "Auditor", content_editor: "Editor", content_approver: "Approver", fee_verifier: "Fee verifier",
};

export async function AdminNav({ user }: { user: Staff }) {
  const org = await getOrg();
  const e = await currentElection(org.id);
  const links = [
    { href: "/admin", label: "Dashboard" },
    { href: "/admin/members", label: "Members" },
    { href: "/admin/register", label: "Register" },
    { href: "/admin/notices", label: "Notices" },
    { href: "/admin/announcements", label: "Announcements" },
    ...(e?.fee.required ? [{ href: "/admin/fees", label: "Fees" }] : []),
    { href: "/admin/nominations", label: "Nominations" },
    { href: "/admin/screening", label: "Screening" },
    { href: "/admin/cases", label: "Claims" },
    { href: "/admin/offices", label: "Offices" },
    { href: "/admin/audit", label: "Audit log" },
  ];
  const roles = user.roles.map((r) => ROLE_NAMES[r] ?? r).join(", ");
  return (
    <div className="admin-bar">
      <AdminNavLinks links={links} />
      <form action={staffLogout} className="admin-who">
        <span>{user.full_name} <span className="muted">({roles})</span></span>
        <a href="/admin/password">Password</a>
        <button className="btn small secondary" type="submit">Sign out</button>
      </form>
    </div>
  );
}
