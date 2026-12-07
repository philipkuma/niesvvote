-- R1 leftovers (withdrawal, nominations received by email) and R2 (screening, clarification,
-- candidate lists, claims and counterclaims).

alter table nomination_forms
  add column if not exists channel text not null default 'portal' check (channel in ('portal','email')),
  add column if not exists withdrawn_at timestamptz,
  add column if not exists withdrawal_reason text,
  add column if not exists screening_outcome text check (screening_outcome in ('eligible','ineligible')),
  add column if not exists screened_at timestamptz,
  add column if not exists recorded_by uuid references staff_users(id);   -- staff member who logged an emailed nomination

-- One row per screening recommendation. A second person approves or returns it; the owner may do both.
create table screening_reviews (
  id                  uuid primary key default gen_random_uuid(),
  organisation_id     uuid not null references organisations(id),
  election_id         uuid not null references elections(id),
  nomination_form_id  uuid not null references nomination_forms(id),
  checklist           jsonb not null,          -- {item_key: {result: met|not_met|na, note}}
  recommendation      text not null check (recommendation in ('eligible','ineligible')),
  reason              text not null,
  state               text not null default 'recommended' check (state in ('recommended','approved','returned','superseded')),
  recommended_by      uuid not null references staff_users(id),
  recommended_at      timestamptz not null default now(),
  decided_by          uuid references staff_users(id),
  decided_at          timestamptz,
  decision_note       text,
  owner_override      boolean not null default false,
  check (decided_by is null or decided_by <> recommended_by or owner_override)
);
create unique index screening_reviews_live on screening_reviews (nomination_form_id) where state in ('recommended','approved');

create table clarifications (
  id                  uuid primary key default gen_random_uuid(),
  organisation_id     uuid not null references organisations(id),
  nomination_form_id  uuid not null references nomination_forms(id),
  question            text not null,
  asked_by            uuid not null references staff_users(id),
  asked_at            timestamptz not null default now(),
  respond_by          timestamptz not null,
  state               text not null default 'open' check (state in ('open','answered','closed')),
  response            text,
  response_file_id    uuid references nomination_files(id),
  responded_at        timestamptz,
  closed_by           uuid references staff_users(id),
  closed_at           timestamptz
);

-- Published candidate lists; entries are the exact rows shown, hashed so the published text can be checked.
create table candidate_lists (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  election_id      uuid not null references elections(id),
  kind             text not null check (kind in ('provisional','final')),
  version          int not null,
  entries          jsonb not null,
  entries_sha256   text not null,
  notice_id        uuid references notices(id),
  created_by       uuid references staff_users(id),
  created_at       timestamptz not null default now(),
  unique (election_id, kind, version)
);

-- Claims and counterclaims. Under the NIESV guidelines they arrive by email and are logged here by the Committee.
create table cases (
  id                  uuid primary key default gen_random_uuid(),
  organisation_id     uuid not null references organisations(id),
  election_id         uuid not null references elections(id),
  case_no             text not null,
  kind                text not null check (kind in ('claim','counterclaim')),
  received_via        text not null default 'email' check (received_via in ('email','portal','letter')),
  received_at         timestamptz not null,
  claimant_name       text not null,
  claimant_member_id  uuid references members(id),
  claimant_contact    text,
  nomination_form_id  uuid references nomination_forms(id),   -- the candidate the case concerns
  related_case_id     uuid references cases(id),              -- a counterclaim answers a claim
  subject             text not null,
  summary             text not null,
  state               text not null default 'open' check (state in ('open','ruling_proposed','ruled','withdrawn')),
  ruling_outcome      text check (ruling_outcome in ('upheld','partly_upheld','dismissed','struck_out')),
  ruling              text,
  ruled_by            uuid references staff_users(id),
  ruled_at            timestamptz,
  approved_by         uuid references staff_users(id),
  approved_at         timestamptz,
  owner_override      boolean not null default false,
  logged_by           uuid not null references staff_users(id),
  created_at          timestamptz not null default now(),
  unique (organisation_id, case_no),
  check (approved_by is null or approved_by <> ruled_by or owner_override)
);

create table case_files (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id),
  case_id          uuid not null references cases(id),
  label            text not null,
  storage_key      text not null,
  sha256           text not null,
  mime             text not null,
  size_bytes       int not null,
  uploaded_by      uuid references staff_users(id),
  uploaded_at      timestamptz not null default now()
);

alter table screening_reviews enable row level security;
alter table clarifications enable row level security;
alter table candidate_lists enable row level security;
alter table cases enable row level security;
alter table case_files enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on screening_reviews, clarifications, candidate_lists, cases, case_files from anon, authenticated';
  end if;
end $$;
