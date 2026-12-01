import { sql } from "./db";

export type IssuanceRow = {
  serial_no: string; state: string; mode: string; issued_at: Date | null; created_at: Date; downloaded_count: number;
  membership_no: string; member_name: string; branch: string | null; grade: string | null; position: string;
};

export async function issuanceRows(orgId: string) {
  return sql<IssuanceRow[]>`
    select f.serial_no, f.state, f.mode, f.issued_at, f.created_at, f.downloaded_count, m.membership_no,
           concat_ws(' ', m.title, m.first_name, m.last_name) as member_name, m.branch, m.grade, p.title as position
    from nomination_forms f join members m on m.id = f.member_id join positions p on p.id = f.position_id
    where f.organisation_id = ${orgId} order by f.serial_no`;
}

