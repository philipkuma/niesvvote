-- R1 configuration for the NIESV 1st VP by-election: documents to upload and sponsor eligibility.
update elections e set nomination_form = jsonb_set(
  e.nomination_form || jsonb_build_object(
    'sponsor_eligibility', jsonb_build_object('grades', jsonb_build_array('Fellow'), 'must_be_financial', true),
    'attachments', '[
      {"key": "candidate_photo", "label": "Your passport photograph", "accept": "image", "required": true},
      {"key": "sponsor_photo", "label": "Passport photograph of your sponsor", "accept": "image", "required": true},
      {"key": "cosponsor_photo", "label": "Passport photograph of your co-sponsor", "accept": "image", "required": true},
      {"key": "agent_photo", "label": "Passport photograph of your agent", "accept": "image", "required": true},
      {"key": "affidavit", "label": "Sworn affidavit", "hint": "That you have not been convicted of a criminal offence or found guilty of misconduct (see Part A).", "accept": "document", "required": true},
      {"key": "council_resignation", "label": "Letter of resignation from Council", "hint": "Only if you serve on the National Council other than as a Branch Chairman (guidelines 2 VI).", "accept": "document", "required": false},
      {"key": "signed_form", "label": "Your completed and signed nomination form", "hint": "Scan every page of the printed form, signed by you, your sponsor, co-sponsor and agent, into one PDF.", "accept": "document", "required": true, "modes": ["download_upload"]}
    ]'::jsonb),
  '{sections}',
  (select jsonb_agg(case when s->>'key' = 'attachments'
     then s || '{"note": "Upload the passport photographs of your sponsor, co-sponsor and agent, and your sworn affidavit, on your form page before you submit."}'::jsonb
     else s end order by ord)
   from jsonb_array_elements(e.nomination_form->'sections') with ordinality as t(s, ord)))
from organisations o
where o.id = e.organisation_id and o.slug = 'niesv' and e.slug = '1vp-by-election-2027';

-- Help: submission is now open.
update notices n set sort_order = 29 from organisations o
where n.organisation_id = o.id and o.slug = 'niesv' and n.kind = 'faq' and n.title = 'What happens after I submit?';
update notices n set body = replace(n.body, 'You will upload the signed copy when submission opens.', 'You then upload a scan of the signed form on your form page.')
from organisations o where n.organisation_id = o.id and o.slug = 'niesv' and n.kind = 'faq' and n.title = 'Should I complete the form online or download it?';
update notices n set body = replace(n.body, 'These are uploaded when submission opens.', 'You upload these on your form page before you submit. Photographs must be JPG or PNG; other documents can be PDF, JPG or PNG, up to 4 MB each.')
from organisations o where n.organisation_id = o.id and o.slug = 'niesv' and n.kind = 'faq' and n.title = 'What do I need to submit with my nomination?';

with e as (select e.id as election_id, e.organisation_id from elections e join organisations o on o.id = e.organisation_id
           where o.slug = 'niesv' and e.slug = '1vp-by-election-2027')
insert into notices (organisation_id, election_id, kind, title, body, state, publish_at, sort_order)
select organisation_id, election_id, 'faq', v.title, v.body, 'published', now(), v.ord
from e, (values
  ('How do I submit my nomination?',
$$Open your form from "My portal". When every part is complete and your documents are uploaded, the checklist on the form page shows a tick against each item and the "Submit and send to my sponsors" button appears.

Submitting sends your form to your sponsor and co-sponsor by email. Your nomination counts as submitted once both have confirmed in the portal, and this must happen by 5 January 2027 at 11:59pm. Submit early so your sponsors have time to respond.

While you wait, your form is locked. If you need to change something, choose "Take the form back to edit". This cancels both requests, and you submit again when ready.$$, 26),

  ('Who can be my sponsor or co-sponsor?',
$$Your sponsor and co-sponsor must each be a Fellow who is a financial member, with an email address on the membership register so they can sign in and confirm. They must be two different people, and neither can be you.

Your agent must be a member on the register.

The checklist on your form page looks up each membership number and shows the name on the register, so you can check you have the right person.$$, 27),

  ('I have been named as a sponsor. What do I do?',
$$You will receive an email from the portal. Sign in with your membership ID and surname, then open the request from "My portal". Read the candidate's form, then confirm or decline. If you decline, give a short reason: the candidate sees it.

Respond before the closing date for submission, 5 January 2027 at 11:59pm. A nomination is not submitted until both the sponsor and co-sponsor have confirmed.$$, 28)
) as v(title, body, ord)
where not exists (select 1 from notices n where n.organisation_id = e.organisation_id and n.kind = 'faq'
                  and n.title = v.title and n.state in ('published', 'draft', 'pending_approval'));
