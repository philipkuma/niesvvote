-- Email announcements to members (broadcasts) with per-recipient delivery tracking.
create table broadcasts (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  subject          text not null,
  body             text not null,                    -- light markdown: ## headings, - bullets, 1. steps, **bold**, | tables |, links
  state            text not null default 'draft' check (state in ('draft','sending','sent')),
  created_by       uuid references staff_users(id),
  edited_at        timestamptz not null default now(),
  test_sent_to     text,
  test_sent_at     timestamptz,
  started_by       uuid references staff_users(id),
  started_at       timestamptz,
  finished_at      timestamptz,
  created_at       timestamptz not null default now()
);

create table broadcast_deliveries (
  id               bigserial primary key,
  broadcast_id     uuid not null references broadcasts(id),
  organisation_id  uuid not null references organisations(id),
  email            text not null,                    -- lower-cased; one email per address even when members share one
  member_id        uuid references members(id),
  status           text not null default 'pending' check (status in ('pending','sending','sent','failed')),
  batch_key        text,                             -- also the provider idempotency key, so a retried batch is never sent twice
  claimed_at       timestamptz,
  provider_ref     text,
  error            text,
  sent_at          timestamptz,
  unique (broadcast_id, email)
);
create index broadcast_deliveries_work on broadcast_deliveries (broadcast_id, status);

alter table broadcasts enable row level security;
alter table broadcast_deliveries enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on broadcasts, broadcast_deliveries from anon, authenticated';
    execute 'revoke all on sequence broadcast_deliveries_id_seq from anon, authenticated';
  end if;
end $$;

-- The organisation owner is exempt from second-person approval. Such rows are flagged so the
-- self-approval stays visible; for everyone else the database still refuses it.
alter table member_status_changes add column if not exists owner_override boolean not null default false;
alter table member_status_changes drop constraint if exists member_status_changes_check;
alter table member_status_changes add constraint member_status_changes_check
  check (approved_by is null or approved_by <> requested_by or owner_override);
alter table notices add column if not exists owner_override boolean not null default false;
alter table notices drop constraint if exists notices_check;
alter table notices add constraint notices_check
  check (approved_by is null or authored_by is null or approved_by <> authored_by or owner_override);
