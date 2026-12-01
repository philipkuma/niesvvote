-- Saved results of member-register imports (trial runs and applied imports).
create table if not exists import_reports (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  staff_id         uuid references staff_users(id),
  file_name        text not null,
  file_sha256      text not null,
  dry_run          boolean not null,
  report           jsonb not null,
  created_at       timestamptz not null default now()
);
create index if not exists import_reports_org on import_reports (organisation_id, created_at desc);
alter table import_reports enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on import_reports from anon, authenticated';
  end if;
end $$;

-- Staff start with a temporary password and are prompted to change it.
alter table staff_users add column if not exists password_changed_at timestamptz;
