-- Modular Election Platform — R0 schema
-- Every tenant-owned row carries organisation_id. All access is server-side;
-- no table is exposed to browser clients.

create extension if not exists pgcrypto;

-- ───────────────────────── Tenancy ─────────────────────────
create table organisations (
  id              uuid primary key default gen_random_uuid(),
  slug            text not null unique,
  name            text not null,
  short_name      text not null,
  primary_domain  text unique,                 -- e.g. vote.niesv.org.ng
  time_zone       text not null default 'Africa/Lagos',
  brand           jsonb not null default '{}', -- logo_url, primary_colour, accent_colour
  terminology     jsonb not null default '{}', -- {"voter":"member","sponsor":"sponsor"}
  contacts        jsonb not null default '{}', -- email, phone, whatsapp, hours
  otp_channel     text not null default 'email' check (otp_channel in ('email','sms','email_then_sms','sms_then_email')),
  created_at      timestamptz not null default now()
);

create table organisation_domains (
  domain          text primary key,
  organisation_id uuid not null references organisations(id) on delete cascade
);

-- ───────────────────────── People ─────────────────────────
-- Members come from the organisation's authoritative record (CSV import).
create table members (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisations(id),
  membership_no     text not null,                 -- organisation-defined unique id
  title             text,
  first_name        text not null,
  last_name         text not null,
  other_names       text,
  email             text,
  phone             text,                           -- E.164
  grade             text,                           -- e.g. Fellow, Associate
  branch            text,
  is_financial      boolean not null default false,
  financial_as_of   date,
  attributes        jsonb not null default '{}',   -- org-specific eligibility attributes
  status            text not null default 'active' check (status in ('active','suspended','deceased','removed')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organisation_id, membership_no)
);
create index members_org_email on members (organisation_id, lower(email));
create index members_org_phone on members (organisation_id, phone);

-- Financial-status changes are maker-checker controlled (R3 adds the UI;
-- the table exists now so imports and corrections are traceable from day one).
create table member_status_changes (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  member_id        uuid not null references members(id),
  field            text not null,
  old_value        text,
  new_value        text,
  reason           text not null,
  requested_by     uuid,
  approved_by      uuid,
  state            text not null default 'pending' check (state in ('pending','approved','rejected')),
  created_at       timestamptz not null default now(),
  decided_at       timestamptz,
  check (approved_by is null or approved_by <> requested_by)
);

-- Committee / administrator accounts. Named, password + email OTP (2 factors).
create table staff_users (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  email            text not null,
  full_name        text not null,
  password_hash    text not null,
  roles            text[] not null default '{}',  -- org_owner, election_admin, reviewer, register_officer, returning_officer, auditor, content_editor, content_approver, fee_verifier
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  unique (organisation_id, email)
);

-- ───────────────────────── Elections ─────────────────────────
create table elections (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  slug             text not null,
  title            text not null,
  description      text,
  status           text not null default 'draft' check (status in ('draft','approved','active','closed','declared','archived')),
  config_version   int not null default 1,
  -- Nomination configuration (PRD NOM-10, NOM-11)
  nomination_mode  text not null default 'online' check (nomination_mode in ('online','download_upload','both')),
  fee              jsonb not null default '{"required": false}',
     -- {"required":true,"amount_kobo":5000000,"currency":"NGN","gate":"before_issuance"|"before_submission",
     --  "bank":{"name":"","account_name":"","account_number":""},"instructions":""}
  candidate_eligibility jsonb not null default '{}', -- {"must_be_financial":true,"grades":["Fellow"]}
  nomination_form  jsonb not null default '{"sections":[]}', -- form builder schema (sections → fields)
  created_at       timestamptz not null default now(),
  unique (organisation_id, slug)
);

create table positions (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  election_id      uuid not null references elections(id),
  title            text not null,
  description      text,
  seats            int not null default 1 check (seats > 0),
  sort_order       int not null default 0,
  is_consequential boolean not null default false,
  is_open_for_nomination boolean not null default true,
  added_in_version int not null default 1,
  -- Per-position nomination window overrides the election phase (consequential offices).
  nomination_opens_at  timestamptz,
  nomination_closes_at timestamptz,
  created_at       timestamptz not null default now()
);

create table election_phases (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  election_id      uuid not null references elections(id),
  code             text not null,   -- nomination_issuance, nomination_submission, screening, register_publication, ballot_list, voting_guidelines, campaign, manifesto, voting, collation, declaration
  label            text not null,
  starts_at        timestamptz,
  ends_at          timestamptz,
  date_note        text,            -- free text when the guideline gives no time ("1st day of conference")
  sort_order       int not null default 0,
  is_public        boolean not null default true,
  unique (election_id, code),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

-- ───────────────────────── Content ─────────────────────────
create table notices (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  election_id      uuid references elections(id),
  kind             text not null default 'notice' check (kind in ('notice','guideline','faq','page')),
  title            text not null,
  body             text not null,           -- plain text / light markdown
  state            text not null default 'draft' check (state in ('draft','pending_approval','published','withdrawn','superseded')),
  publish_at       timestamptz,
  version          int not null default 1,
  supersedes_id    uuid references notices(id),
  pinned           boolean not null default false,
  sort_order       int not null default 0,
  authored_by      uuid references staff_users(id),
  approved_by      uuid references staff_users(id),
  approved_at      timestamptz,
  withdrawn_reason text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (approved_by is null or authored_by is null or approved_by <> authored_by)
);

create table documents (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  election_id      uuid references elections(id),
  title            text not null,
  storage_key      text not null,
  mime_type        text not null,
  size_bytes       int not null,
  sha256           text not null,
  is_public        boolean not null default false,
  uploaded_by      uuid references staff_users(id),
  created_at       timestamptz not null default now()
);

-- ───────────────────────── Auth ─────────────────────────
create table otp_challenges (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  subject_type     text not null check (subject_type in ('member','staff')),
  subject_id       uuid not null,
  purpose          text not null default 'login',
  channel          text not null check (channel in ('email','sms')),
  destination_hint text not null,           -- masked, e.g. a***@g***.com
  code_hash        text not null,           -- HMAC-SHA256(secret, challenge_id || code); never the code
  attempts         int not null default 0,
  max_attempts     int not null default 5,
  expires_at       timestamptz not null,
  consumed_at      timestamptz,
  request_ip       inet,
  delivery_status  text not null default 'queued',
  provider_ref     text,
  created_at       timestamptz not null default now()
);
create index otp_subject_recent on otp_challenges (subject_type, subject_id, created_at desc);
create index otp_ip_recent on otp_challenges (request_ip, created_at desc);

create table sessions (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  subject_type     text not null check (subject_type in ('member','staff')),
  subject_id       uuid not null,
  token_hash       text not null unique,    -- sha256 of the cookie token
  created_at       timestamptz not null default now(),
  last_seen_at     timestamptz not null default now(),
  expires_at       timestamptz not null,
  revoked_at       timestamptz,
  ip               inet,
  user_agent       text
);

-- ───────────────────────── Nominations (R0: issuance + fee) ─────────────────────────
-- A nomination form is "issued" to a member for a position. Issuance gives a
-- unique serial number. R1 adds submission, sponsors and agents to this record.
create table nomination_forms (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  election_id      uuid not null references elections(id),
  position_id      uuid not null references positions(id),
  member_id        uuid not null references members(id),
  serial_no        text not null,
  mode             text not null check (mode in ('online','download_upload')),
  state            text not null default 'awaiting_fee'
                   check (state in ('awaiting_fee','issued','draft','submitted','withdrawn','void')),
  draft_data       jsonb not null default '{}',
  issued_at        timestamptz,
  downloaded_count int not null default 0,
  last_downloaded_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, serial_no),
  unique (election_id, position_id, member_id)
);

create table fee_payments (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  election_id      uuid not null references elections(id),
  nomination_form_id uuid not null references nomination_forms(id),
  member_id        uuid not null references members(id),
  method           text not null default 'bank_transfer_proof' check (method in ('bank_transfer_proof','gateway')),
  amount_kobo      bigint not null check (amount_kobo >= 0),
  payer_name       text not null,
  bank_reference   text not null,
  paid_on          date not null,
  proof_storage_key text,
  proof_sha256     text,
  proof_mime       text,
  state            text not null default 'pending' check (state in ('pending','verified','rejected')),
  decision_note    text,
  decided_by       uuid references staff_users(id),
  decided_at       timestamptz,
  created_at       timestamptz not null default now()
);
create unique index fee_one_pending_or_verified
  on fee_payments (nomination_form_id) where state in ('pending','verified');

-- ───────────────────────── Audit (append-only, hash-chained) ─────────────────────────
create table audit_events (
  seq              bigserial primary key,
  id               uuid not null default gen_random_uuid() unique,
  organisation_id  uuid references organisations(id),
  election_id      uuid,
  actor_type       text not null check (actor_type in ('member','staff','system','platform')),
  actor_id         uuid,
  action           text not null,
  target_type      text,
  target_id        uuid,
  reason           text,
  detail           jsonb not null default '{}',   -- never OTP values, never ballot choices
  ip               inet,
  correlation_id   text,
  occurred_at      timestamptz not null default clock_timestamp(),
  prev_hash        text,
  hash             text
);
create index audit_org_time on audit_events (organisation_id, occurred_at desc);

-- Chain each event to the previous one so any edit or deletion is detectable.
create or replace function audit_chain() returns trigger language plpgsql
  set search_path = public, extensions as $$
declare
  last_hash text;
begin
  perform pg_advisory_xact_lock(hashtext('audit_events_chain'));
  select hash into last_hash from audit_events order by seq desc limit 1;
  new.prev_hash := coalesce(last_hash, 'GENESIS');
  new.hash := encode(digest(
      new.prev_hash || '|' || new.id::text || '|' || coalesce(new.organisation_id::text,'') || '|' ||
      new.actor_type || '|' || coalesce(new.actor_id::text,'') || '|' || new.action || '|' ||
      coalesce(new.target_type,'') || '|' || coalesce(new.target_id::text,'') || '|' ||
      coalesce(new.reason,'') || '|' || new.detail::text || '|' ||
      to_char(new.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), 'sha256'), 'hex');
  return new;
end $$;

create trigger audit_events_chain before insert on audit_events
  for each row execute function audit_chain();

create or replace function audit_immutable() returns trigger language plpgsql
  set search_path = public as $$
begin
  raise exception 'audit_events is append-only';
end $$;

create trigger audit_events_no_update before update or delete on audit_events
  for each row execute function audit_immutable();
create trigger audit_events_no_truncate before truncate on audit_events
  for each statement execute function audit_immutable();

-- Nomination serial numbers: per-election counter.
create table serial_counters (
  election_id uuid primary key references elections(id),
  next_value  int not null default 1
);
