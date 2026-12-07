-- R2 configuration: the screening checklist, taken from section 2 of the NIESV election guidelines.
update elections e set nomination_form = e.nomination_form || jsonb_build_object('screening', jsonb_build_object('checklist', '[
  {"key": "fellow", "label": "Candidate is a Fellow", "hint": "Guidelines 2 III.", "auto": "grade"},
  {"key": "financial", "label": "Candidate is a professional financial member", "hint": "Guidelines 2 I and 2 IV a.", "auto": "financial"},
  {"key": "council_tenure", "label": "Council membership: at least 5 continuous years, or 6 years in aggregate", "hint": "Guidelines 2 III. Check against Council records."},
  {"key": "not_consecutive", "label": "Has not held this office for two consecutive years", "hint": "Guidelines 2 II."},
  {"key": "no_misconduct", "label": "Not found guilty of professional malpractice or misconduct by the Institution or the Registration Board", "hint": "Guidelines 2 IV b."},
  {"key": "not_dismissed", "label": "Not dismissed from the services of an employer", "hint": "Guidelines 2 IV c."},
  {"key": "no_conviction", "label": "Not convicted of a criminal offence; sworn affidavit provided", "hint": "Guidelines 2 IV d and Part A of the form."},
  {"key": "attendance", "label": "If a current Council member: at least 50% attendance at meetings in the year of election", "hint": "Guidelines 2 V. Mark not applicable if not on Council."},
  {"key": "resignation", "label": "If a Council member other than a Branch Chairman: resigned, with the letter sent at least 5 days before submitting", "hint": "Guidelines 2 VI. Mark not applicable if not on Council or a Branch Chairman."},
  {"key": "sponsors", "label": "Sponsor and co-sponsor are Fellows who are financial members and have confirmed", "auto": "sponsors"},
  {"key": "documents", "label": "Form complete with every required document", "auto": "documents"},
  {"key": "on_time", "label": "Submitted by the closing date", "hint": "Guidelines 3 iii.", "auto": "on_time"}
]'::jsonb))
from organisations o
where o.id = e.organisation_id and o.slug = 'niesv' and e.slug = '1vp-by-election-2027';

-- R3: the financial-status cut-off defaults to the end of the register publication period, so members can
-- inspect the provisional register and ask for corrections before status is fixed. To be confirmed by the Committee.
update elections e set financial_cutoff_at = coalesce(e.financial_cutoff_at, '2027-01-14 23:59:59+01'), register_publication = 'members'
from organisations o where o.id = e.organisation_id and o.slug = 'niesv' and e.slug = '1vp-by-election-2027';
