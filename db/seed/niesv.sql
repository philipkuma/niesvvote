-- NIESV workspace and the 1st Vice President by-election (2027).
-- Dates are from the Electoral Committee timetable and guidelines of 17 Nov 2026.
-- Issuance: 30 Nov - 14 Dec 2026 (closed 6 Dec per the timetable on 8 Dec, reopened to 14 Dec on the owner's instruction 10 Dec). Submission uses the
-- guidelines' closing date (5 Jan 2027, 11:59pm). Confirm with the Committee.

insert into organisations (slug, name, short_name, primary_domain, time_zone, brand, terminology, contacts, otp_channel)
values (
  'niesv',
  'Nigerian Institution of Estate Surveyors and Valuers',
  'NIESV',
  null,
  'Africa/Lagos',
  '{"primary_colour": "#1F2B66", "accent_colour": "#C9A227", "logo_data_url": "data:image/png;base64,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"}',
  '{"voter":"member","candidate":"candidate","sponsor":"sponsor","co_sponsor":"co-sponsor"}',
  '{"committee":"Electoral Committee (2026-2028)","email":"electoralcommittee2628@gmail.com","chairman":"ESV. Peter Ngobar, FNIVS, RSV","secretary":"ESV. Abubakar Ibrahim, MNIVS, RSV"}',
  'email'
)
on conflict (slug) do nothing;

with o as (select id from organisations where slug = 'niesv')
insert into elections (organisation_id, slug, title, description, status, nomination_mode, fee, candidate_eligibility, nomination_form)
select o.id,
  '1vp-by-election-2027',
  'By-Election into the Office of the 1st Vice President',
  'By-election into the office of the 1st Vice President, vacant following the passing of ESV (Dr) Emmanuel Mark, and any consequential position arising from it.',
  'draft',
  'both',
  '{"required": false, "currency": "NGN", "gate": "before_issuance", "amount_kobo": 0, "bank": {"name": "", "account_name": "", "account_number": ""}, "instructions": "To be confirmed by the Electoral Committee."}',
  '{"must_be_financial": true, "grades": ["Fellow"]}',
  '{
 "sections": [
  {
   "key": "part_a",
   "title": "Part A: Candidate",
   "note": "I consent to my nomination by my sponsor and co-sponsor, and I am willing and ready to contest election for the position stated on this form.",
   "fields": [
    {
     "key": "full_name",
     "label": "Full name (surname first)",
     "type": "text",
     "required": true,
     "prefill": "member.full_name_surname_first"
    },
    {
     "key": "membership_no",
     "label": "Membership number",
     "type": "text",
     "required": true,
     "prefill": "member.membership_no",
     "readonly": true
    },
    {
     "key": "grade",
     "label": "Membership grade",
     "type": "text",
     "required": true,
     "prefill": "member.grade"
    },
    {
     "key": "years_on_grade",
     "label": "Number of years on the grade",
     "type": "number",
     "required": true
    },
    {
     "key": "address",
     "label": "Address",
     "type": "textarea",
     "required": true
    },
    {
     "key": "phone",
     "label": "Phone number",
     "type": "tel",
     "required": true,
     "prefill": "member.phone"
    },
    {
     "key": "email",
     "label": "Email address",
     "type": "email",
     "required": true,
     "prefill": "member.email"
    },
    {
     "key": "profile",
     "label": "Brief statement of professional status and qualifications (profile)",
     "type": "textarea",
     "required": true
    },
    {
     "key": "council_service",
     "label": "Are you currently serving in the National Council? If yes, state the position held",
     "type": "textarea",
     "required": true
    },
    {
     "key": "affidavit_ack",
     "label": "I will attach a duly sworn affidavit that I have not been convicted of any criminal offence by a court of competent jurisdiction, or of misconduct by the Professional Practice Committee, Disciplinary Committee, National Council or Annual General Meeting.",
     "type": "checkbox",
     "required": true
    }
   ]
  },
  {
   "key": "sponsor",
   "title": "Part B: Sponsor",
   "note": "The sponsor nominates the candidate to contest for the position stated on this form.",
   "fields": [
    {
     "key": "sponsor_full_name",
     "label": "Sponsor''s full name (surname first)",
     "type": "text",
     "required": true
    },
    {
     "key": "sponsor_membership_no",
     "label": "Membership number",
     "type": "text",
     "required": true
    },
    {
     "key": "sponsor_grade",
     "label": "Membership grade",
     "type": "select",
     "options": [
      "Fellow",
      "Member"
     ],
     "required": true
    },
    {
     "key": "sponsor_address",
     "label": "Address",
     "type": "textarea",
     "required": true
    },
    {
     "key": "sponsor_phone",
     "label": "Phone number",
     "type": "tel",
     "required": true
    },
    {
     "key": "sponsor_email",
     "label": "Email address",
     "type": "email",
     "required": true
    }
   ]
  },
  {
   "key": "cosponsor",
   "title": "Part C: Co-sponsor",
   "note": "The co-sponsor supports the nomination of the candidate for the position stated on this form.",
   "fields": [
    {
     "key": "cosponsor_full_name",
     "label": "Co-sponsor''s full name (surname first)",
     "type": "text",
     "required": true
    },
    {
     "key": "cosponsor_membership_no",
     "label": "Membership number",
     "type": "text",
     "required": true
    },
    {
     "key": "cosponsor_grade",
     "label": "Membership grade",
     "type": "select",
     "options": [
      "Fellow",
      "Member"
     ],
     "required": true
    },
    {
     "key": "cosponsor_address",
     "label": "Address",
     "type": "textarea",
     "required": true
    },
    {
     "key": "cosponsor_phone",
     "label": "Phone number",
     "type": "tel",
     "required": true
    },
    {
     "key": "cosponsor_email",
     "label": "Email address",
     "type": "email",
     "required": true
    }
   ]
  },
  {
   "key": "agent",
   "title": "Part D: Candidate''s agent",
   "note": "The agent represents the candidate at the opening of the election portal, during voting and at collation.",
   "fields": [
    {
     "key": "agent_full_name",
     "label": "Agent''s full name (surname first)",
     "type": "text",
     "required": true
    },
    {
     "key": "agent_membership_no",
     "label": "Membership number",
     "type": "text",
     "required": true
    },
    {
     "key": "agent_grade",
     "label": "Membership grade",
     "type": "select",
     "options": [
      "Fellow",
      "Member"
     ],
     "required": true
    },
    {
     "key": "agent_address",
     "label": "Address",
     "type": "textarea",
     "required": true
    },
    {
     "key": "agent_phone",
     "label": "Phone number",
     "type": "tel",
     "required": true
    },
    {
     "key": "agent_email",
     "label": "Email address",
     "type": "email",
     "required": true
    }
   ]
  },
  {
   "key": "attachments",
   "title": "Attachments",
   "note": "Upload the passport photographs of your sponsor, co-sponsor and agent, and your sworn affidavit, on your form page before you submit.",
   "fields": []
  }
 ]
}'
from o
on conflict (organisation_id, slug) do nothing;

with e as (select e.id as election_id, e.organisation_id from elections e join organisations o on o.id = e.organisation_id
           where o.slug = 'niesv' and e.slug = '1vp-by-election-2027')
insert into positions (organisation_id, election_id, title, description, seats, sort_order)
select organisation_id, election_id, 'First Vice President',
  'Open to Fellows with continuous Council membership of at least 5 years or an aggregate of 6 years.', 1, 1
from e
where not exists (select 1 from positions p where p.election_id = e.election_id);

with e as (select e.id as election_id, e.organisation_id from elections e join organisations o on o.id = e.organisation_id
           where o.slug = 'niesv' and e.slug = '1vp-by-election-2027')
insert into election_phases (organisation_id, election_id, code, label, starts_at, ends_at, date_note, sort_order)
select e.organisation_id, e.election_id, v.code, v.label, v.starts_at::timestamptz, v.ends_at::timestamptz, v.note, v.ord
from e, (values
  ('guidelines',            'Publication of election guidelines',              '2026-11-22 00:00+01', '2026-11-29 23:59:59+01', null, 1),
  ('nomination_issuance',   'Issuance of nomination forms (via this portal)',  '2026-11-30 00:00+01', '2026-12-14 23:59:59+01', null, 2),
  ('nomination_submission', 'Submission of completed nomination forms',        '2026-12-07 00:00+01', '2027-01-05 23:59:59+01',
     'Closing date for submission of nomination forms: 5 January 2027, 11:59pm (guidelines 3(iii)).', 3),
  ('screening',             'Screening and provisional list of candidates; claims and counter-claims', '2027-01-06 00:00+01', '2027-01-11 23:59:59+01', null, 4),
  ('register_publication',  'Publication of voters register',                  '2027-01-12 00:00+01', '2027-01-14 23:59:59+01',
     null, 5),
  ('ballot_list',           'Publication of ballot list',                      '2027-01-15 00:00+01', '2027-01-21 23:59:59+01', null, 6),
  ('final_candidates',      'Display of final list of candidates and sponsors','2027-01-22 00:00+01', '2027-01-31 23:59:59+01', null, 7),
  ('ballot_list_council',   'Issuance of ballot list to National Council',     '2027-01-22 00:00+01', '2027-01-28 23:59:59+01', null, 8),
  ('voting_guidelines',     'Issuance of voting guidelines to financial members', '2027-01-29 00:00+01', '2027-01-31 23:59:59+01', null, 9),
  ('campaign',              'Election campaign',                               '2027-02-01 00:00+01', '2027-03-10 23:59:59+01',
     null, 10),
  ('manifesto',             'Manifesto presentation by candidates',            '2027-03-11 00:00+01', '2027-03-13 23:59:59+01', null, 11),
  ('voting',                'Voting (e-voting only)',                          '2027-03-15 00:00+01', '2027-03-22 23:59:59+01',
     'Opens 12:00 midnight (00:00) Monday 15 March; closes 11:59pm Monday 22 March 2027.', 12),
  ('collation',             'Collation and declaration of results',            '2027-03-23 00:00+01', '2027-03-25 23:59:59+01', null, 13),
  ('declaration',           'Certificate of return and oath of office',         null, null,
     'First day of the forthcoming conference in Ondo State, 2027.', 14)
) as v(code, label, starts_at, ends_at, note, ord)
on conflict (election_id, code) do nothing;
