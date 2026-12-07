-- R1: nomination submission, sponsor and co-sponsor confirmation, uploaded documents.

-- awaiting_sponsors: the candidate has submitted; the form is locked until both sponsors confirm.
alter table nomination_forms drop constraint if exists nomination_forms_state_check;
alter table nomination_forms add constraint nomination_forms_state_check
  check (state in ('awaiting_fee','issued','draft','awaiting_sponsors','submitted','withdrawn','void'));
alter table nomination_forms
  add column if not exists sent_for_confirmation_at timestamptz,
  add column if not exists submitted_at timestamptz,
  add column if not exists locked_data jsonb,          -- the answers exactly as sent to the sponsors
  add column if not exists submission_hash text;      -- sha256 over the locked answers, file hashes and confirmations

create table nomination_files (
  id                  uuid primary key default gen_random_uuid(),
  organisation_id     uuid not null references organisations(id),
  nomination_form_id  uuid not null references nomination_forms(id),
  kind                text not null,
  storage_key         text not null,
  sha256              text not null,
  mime                text not null,
  size_bytes          int not null,
  uploaded_by         uuid references members(id),
  uploaded_at         timestamptz not null default now(),
  superseded_at       timestamptz
);
create unique index nomination_files_current on nomination_files (nomination_form_id, kind) where superseded_at is null;

create table nomination_endorsements (
  id                  uuid primary key default gen_random_uuid(),
  organisation_id     uuid not null references organisations(id),
  election_id         uuid not null references elections(id),
  nomination_form_id  uuid not null references nomination_forms(id),
  role                text not null check (role in ('sponsor','cosponsor')),
  member_id           uuid not null references members(id),
  state               text not null default 'pending' check (state in ('pending','confirmed','declined','cancelled')),
  requested_at        timestamptz not null default now(),
  decided_at          timestamptz,
  decline_reason      text,
  ip                  inet,
  user_agent          text
);
create unique index nomination_endorsements_live on nomination_endorsements (nomination_form_id, role) where state in ('pending','confirmed');
create index nomination_endorsements_member on nomination_endorsements (member_id, state);

alter table nomination_files enable row level security;
alter table nomination_endorsements enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on nomination_files, nomination_endorsements from anon, authenticated';
  end if;
end $$;
