-- Help content for the NIESV portal. FAQs publish directly (no approval step).
-- sort_order groups: 10s signing in, 20s nominations, 30s campaign and voting, 40s about the portal.
delete from notices n using organisations o
where n.organisation_id = o.id and o.slug = 'niesv' and n.kind = 'faq' and n.state = 'draft';

with e as (select e.id as election_id, e.organisation_id from elections e join organisations o on o.id = e.organisation_id
           where o.slug = 'niesv' and e.slug = '1vp-by-election-2027')
insert into notices (organisation_id, election_id, kind, title, body, state, publish_at, sort_order)
select organisation_id, election_id, 'faq', v.title, v.body, 'published', now(), v.ord
from e, (values
  ('How do I sign in?',
$$Select "Member sign-in" at the top of any page. Enter your membership ID (for example FL01234 or M05678) and your surname as they appear on your NIESV membership record, then select "Send my code".

We email a 6-digit code to the address on your membership record. Enter it on the next screen to sign in. Each code works once and expires after 10 minutes.$$, 11),

  ('I did not receive my code. What should I do?',
$$Codes are sent from no-reply@contact.niesvvote.org and usually arrive within a minute.

- Check your spam, junk or promotions folder, and search your inbox for "niesvvote".
- Make sure you are checking the email address on your NIESV membership record.
- Wait a minute, then request a new code. You can request up to three codes every 15 minutes.

If you still receive nothing, your email address on the record may be missing or out of date. Contact the Electoral Committee (see "How do I contact the Electoral Committee?").$$, 12),

  ('The portal says it cannot match my details.',
$$Your membership ID and surname must match the NIESV membership record exactly, apart from capital letters. Check that you have entered your surname, not your first name, and that your membership ID includes any letters at the start.

If they still do not match, your record may be spelt differently or you may not be on the current list of financial members. Contact the Electoral Committee with your full name and membership ID so they can check.$$, 13),

  ('My email address or phone number on the record is wrong.',
$$Only the Electoral Committee can change your contact details. Email the Committee with your full name, membership ID and the correct details. Once your record is updated you can sign in as normal.$$, 14),

  ('Who can obtain a nomination form?',
$$Nomination forms for the office of 1st Vice President are open to Fellows who are professional financial members. Under the election guidelines, a candidate must also have served on Council continuously for at least five years, or for six years in aggregate, and must meet the other conditions in section 2 of the guidelines.

A current Council member (other than a Branch Chairman) who wishes to contest must first resign, and send the resignation letter to the National Secretariat, copied to the Electoral Committee, at least five days before submitting the nomination form.

If you are a Fellow and the portal will not issue you a form, contact the Electoral Committee.$$, 21),

  ('How do I obtain a nomination form, and is there a fee?',
$$Sign in, open "My portal" and choose "Obtain nomination form". Forms were issued through the portal from 30 November to 6 December 2026, as set in the election timetable. Issuance has closed; forms already issued remain valid. There is no fee for the nomination form in this election.

Each form has a unique serial number (for example NIESV-2027-0001). Keep it for your records.$$, 22),

  ('Should I complete the form online or download it?',
$$You can do either.

- Online: fill in each part of the form in the portal. Your answers save automatically as you type, so you can stop and come back later.
- Download: get a copy of the form already filled in with your details and serial number, print it, complete it by hand and get it signed. You will upload the signed copy when submission opens.

Both routes lead to the same review by the Electoral Committee.$$, 23),

  ('What do I need to submit with my nomination?',
$$Your completed nomination form (Parts A to D), including:

- your own details and a brief profile
- your sponsor's details
- your co-sponsor's details
- your agent's details

You will also need passport photographs of your sponsor, co-sponsor and agent, and a sworn affidavit that you have not been convicted of a criminal offence or found guilty of misconduct by the Institution. These are uploaded when submission opens.

The closing date for submission is 5 January 2027 at 11:59pm.$$, 24),

  ('What does my agent do?',
$$Each candidate appoints one agent. Under the guidelines, the agent represents the candidate at the opening of the election portal, during voting and at the collation of results. All of this takes place online through the portal.$$, 25),

  ('What happens after I submit?',
$$The Electoral Committee screens all nominations between 6 and 11 January 2027 and publishes a provisional list of candidates. Claims and counter-claims about the screening must be sent by email to electoralcommittee2628@gmail.com only.

The final list of candidates and their sponsors is displayed between 22 and 31 January 2027.$$, 26),

  ('What are the campaign rules?',
$$The campaign period is set out in the election timetable. During the campaign:

- use text messages, emails and e-flyers shared on WhatsApp only
- include your name and membership number on every message; anonymous messages are not allowed
- avoid foul or offensive language
- do not offer inducements or branded items
- do not use hard-copy flyers, newspaper adverts, or radio, television or video jingles

Candidates who break the guidelines may be disqualified after investigation.$$, 31),

  ('Who can vote, and when?',
$$Professional financial members of the Institution can vote. Voting is online only, through this portal. It opens at midnight (00:00) on Monday 15 March 2027 and closes at 11:59pm on Monday 22 March 2027.

You will receive voting instructions from the Electoral Committee before voting opens.$$, 32),

  ('Can I vote on any device?',
$$Vote on your own phone, tablet or computer. Under the election guidelines voting is on a one member, one vote and one device, one vote basis: a device used to vote for one member cannot be used to vote for another. If you share a device with another member, plan for each of you to vote on a different device.$$, 33),

  ('Will anyone know how I voted?',
$$No. Your ballot is stored separately from your identity. The Electoral Committee can see that you have voted, so that nobody votes twice, but not how you voted.$$, 34),

  ('Is this the official election website?',
$$Yes. www.niesvvote.org is the only official portal for this election. Emails from the portal come from no-reply@contact.niesvvote.org.

Never share your one-time code with anyone, including officials, candidates or agents. Nobody from the Electoral Committee will ever ask you for it.$$, 41),

  ('Which time zone does the portal use?',
$$All dates and times on the portal are West Africa Time (WAT, UTC+1). If you are outside Nigeria, convert deadlines to your local time.$$, 42),

  ('How do I contact the Electoral Committee?',
$$Email electoralcommittee2628@gmail.com. Include your full name and membership ID so the Committee can find your record quickly.$$, 43)
) as v(title, body, ord)
where not exists (select 1 from notices n where n.organisation_id = e.organisation_id and n.kind = 'faq'
                  and n.title = v.title and n.state in ('published', 'draft', 'pending_approval'));
