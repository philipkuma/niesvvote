import Link from "next/link";
import type { Staff } from "@/lib/request";
import { staffLogout } from "@/app/admin/actions";

export function AdminNav({ user }: { user: Staff }) {
  return (
    <>
      <div className="admin-nav">
        <Link href="/admin">Dashboard</Link>
        <Link href="/admin/members">Members</Link>
        <Link href="/admin/notices">Notices</Link>
        <Link href="/admin/fees">Fee verification</Link>
        <Link href="/admin/nominations">Issuance register</Link>
        <Link href="/admin/audit">Audit log</Link>
        <Link href="/admin/password">Change password</Link>
      </div>
      <form action={staffLogout} className="small muted" style={{ marginBottom: 8 }}>
        Signed in as {user.full_name} ({user.roles.join(", ")}) · <button className="btn small secondary" type="submit">Sign out</button>
      </form>
    </>
  );
}
