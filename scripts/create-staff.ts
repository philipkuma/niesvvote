// Usage: tsx scripts/create-staff.ts <org-slug> <email> "<Full Name>" <role,role,...>
// Prints a one-time initial password. Roles: org_owner, election_admin, reviewer, register_officer,
// returning_officer, auditor, content_editor, content_approver, fee_verifier
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { sql } from "../src/lib/db";
import { audit } from "../src/lib/audit";

const ROLES = ["org_owner", "election_admin", "reviewer", "register_officer", "returning_officer", "auditor", "content_editor", "content_approver", "fee_verifier"];

async function main() {
  const [slug, email, name, roleList] = process.argv.slice(2);
  if (!slug || !email || !name || !roleList) throw new Error('Usage: tsx scripts/create-staff.ts <org-slug> <email> "<Full Name>" <role,role>');
  const roles = roleList.split(",").map((r) => r.trim());
  const bad = roles.filter((r) => !ROLES.includes(r));
  if (bad.length) throw new Error(`Unknown role(s): ${bad.join(", ")}`);
  const [org] = await sql<{ id: string }[]>`select id from organisations where slug = ${slug}`;
  if (!org) throw new Error(`No organisation ${slug}`);
  const password = randomBytes(12).toString("base64url");
  const [u] = await sql<{ id: string }[]>`
    insert into staff_users (organisation_id, email, full_name, password_hash, roles)
    values (${org.id}, ${email.toLowerCase()}, ${name}, ${await bcrypt.hash(password, 12)}, ${roles})
    on conflict (organisation_id, email) do update set full_name = excluded.full_name, roles = excluded.roles, password_hash = excluded.password_hash
    returning id`;
  await audit({ organisationId: org.id, actorType: "platform", action: "staff.provisioned", targetType: "staff_user", targetId: u.id, detail: { email, roles } });
  console.log(`Staff account ready for ${email} with roles ${roles.join(", ")}.\nInitial password (shown once): ${password}`);
  await sql.end();
}
main().catch(async (e) => { console.error(e.message); await sql.end(); process.exit(1); });
