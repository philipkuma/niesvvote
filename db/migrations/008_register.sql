-- R3: financial-status cut-off, register publication, shared-contact review, register freeze,
-- post-freeze exceptions, and announcements to voters only.

alter table elections
  add column if not exists financial_cutoff_at timestamptz,
  add column if not exists register_publication text not null default 'members'
    check (register_publication in ('self_check','members','public'));

-- Members who share an email or phone: each group is reviewed by the Committee before the register is frozen.
create table shared_contact_reviews (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  election_id      uuid not null references elections(id),
  kind             text not null check (kind in ('email','phone')),
  value_hash       text not null,              -- sha256 of the shared value; the value itself stays in members
  member_ids       uuid[] not null,            -- the group as reviewed; a changed group needs a new review
  note             text not null,
  reviewed_by      uuid not null references staff_users(id),
  reviewed_at      timestamptz not null default now(),
  unique (election_id, kind, value_hash)
);

create table voter_registers (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  election_id      uuid not null references elections(id),
  state            text not null default 'proposed' check (state in ('proposed','frozen','rejected')),
  totals           jsonb not null,
  entries_sha256   text not null,
  proposed_by      uuid not null references staff_users(id),
  proposed_at      timestamptz not null default now(),
  decided_by       uuid references staff_users(id),
  decided_at       timestamptz,
  decision_note    text,
  owner_override   boolean not null default false,
  check (decided_by is null or decided_by <> proposed_by or owner_override)
);
create unique index voter_registers_live on voter_registers (election_id) where state in ('proposed','frozen');

create table voter_register_entries (
  register_id      uuid not null references voter_registers(id),
  member_id        uuid not null references members(id),
  membership_no    text not null,
  full_name        text not null,
  grade            text,
  branch           text,
  email            text,                        -- copied at freeze so post-freeze contact edits are visible, not silent
  added_by_exception uuid,
  removed_by_exception uuid,
  primary key (register_id, member_id)
);

create table register_exceptions (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  register_id      uuid not null references voter_registers(id),
  member_id        uuid not null references members(id),
  action           text not null check (action in ('add','remove')),
  reason           text not null,
  state            text not null default 'pending' check (state in ('pending','approved','rejected')),
  requested_by     uuid not null references staff_users(id),
  requested_at     timestamptz not null default now(),
  decided_by       uuid references staff_users(id),
  decided_at       timestamptz,
  decision_note    text,
  owner_override   boolean not null default false,
  check (decided_by is null or decided_by <> requested_by or owner_override)
);

alter table broadcasts add column if not exists audience text not null default 'members' check (audience in ('members','voters'));

alter table shared_contact_reviews enable row level security;
alter table voter_registers enable row level security;
alter table voter_register_entries enable row level security;
alter table register_exceptions enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on shared_contact_reviews, voter_registers, voter_register_entries, register_exceptions from anon, authenticated';
  end if;
end $$;
