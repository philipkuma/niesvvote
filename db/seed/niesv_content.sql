-- Initial content for the NIESV election hub.
-- The published guidelines are loaded as published (they were issued by the
-- Committee on 17 Nov 2026). FAQs are loaded as DRAFTS for Committee approval.

with e as (select e.id as election_id, e.organisation_id from elections e join organisations o on o.id = e.organisation_id
           where o.slug = 'niesv' and e.slug = '1vp-by-election-2027')
insert into notices (organisation_id, election_id, kind, title, body, state, publish_at, pinned, sort_order)
select organisation_id, election_id, 'guideline',
'Guidelines for the By-Election into the Office of the 1st Vice President',
$$Issued by the Electoral Committee (2026-2028) on 17 November 2026.

The office of the 1st Vice President has become vacant following the untimely passing of ESV (Dr) Emmanuel Mark. The following guidelines govern the by-election.

## 1. Elective position(s)
a) First Vice President
b) Any other consequential position arising from this by-election

## 2. Eligibility
To qualify to be voted for, every aspiring candidate must satisfy the following:

I. Only professional financial members shall be eligible to vote and to be voted for.
II. No officer of the Institution shall qualify for re-election into a post, position or office if he has held the same office for two (2) consecutive years.
III. A Fellow with continuous membership of Council for at least five (5) years, or for an aggregate of six (6) years, shall be eligible to contest for the post of First Vice President.
IV. In addition to any other provision of the NIESV Constitution, every intending candidate shall:
  a. be a professional financial member;
  b. not have been found guilty by the Institution or by the Registration Board of professional malpractice or misconduct;
  c. not have been dismissed from the services of his employer; and
  d. not have been convicted of a criminal offence.
V. A current member of Council who did not achieve at least fifty (50) percent attendance at meetings in his/her year of election, without good reasons communicated in writing in advance of and/or immediately after the meeting in question and accepted by Council, shall not be eligible for election or re-election into the Council.
VI. Any Council member (except a Branch Chairman) who desires to contest for the office of 1st Vice President must first resign his position. The letter of resignation shall be forwarded to the National Secretariat and copied to the Electoral Committee not later than five (5) days before submission of the Nomination Form.

## 3. Nomination
i) Nomination of eligible candidates starts on 30 November 2026 and ends on 14 December 2026.
ii) Every candidate shall complete the Nomination Form online and complete all processes by 14 January 2027 at the latest.
iii) Every candidate must ensure that his/her Nomination Form, including the sponsor's, co-sponsor's and agent's sections, is duly completed and submitted online on or before 5 January 2027 at 11:59pm, the closing date for submission of Nomination Forms.

## 4. Screening of candidates and provisional list
Screening, display of the provisional list of candidates and submission of claims shall take place from 6 to 11 January 2027. Claims and counter-claims on the screening exercise shall be sent to electoralcommittee2628@gmail.com only.

## 5. Disqualification
Any candidate who violates these guidelines shall, upon investigation and confirmation, be disqualified.

## 6. Final list of candidates
The final list of candidates and their sponsors shall be displayed online between 22 and 31 January 2027, with voting instructions.

## 7. Campaigns, manifestos, enlightenment and instructions
i) The campaign period is 1 February to 13 March 2027. During this period the Electoral Committee will carry out enlightenment and interaction with eligible candidates.
ii) Campaign modalities:
  - Campaigns may use text messages, emails and e-flyers via WhatsApp only.
  - Candidates must avoid foul or offensive language.
  - Campaigns must be free of any form of inducement or branded items.
  - Hard-copy flyers, newspaper adverts and radio, television or video jingles are prohibited.
  - SMS, e-mails and e-flyers must include the sender's name and membership number. Anonymous messages are not allowed.

## 8. Voting period and moderation
i) Voting shall run for eight (8) days only, opening at 12:00 midnight on Monday 15 March 2027 and closing at 11:59pm on Monday 22 March 2027.
ii) The election shall be conducted by electronic voting (e-voting) only.
iii) Multiple voting using many devices will invalidate such votes. Voting is on a one device, one vote basis.
iv) Each candidate will assign an agent to represent him/her at the opening of the election portal, during voting and during collation.
v) Publication of the voters register, issuance of the ballot list to Council and related activities shall take place between 12 December 2026 and 31 January 2027.

## 9. Collation of votes
Collation of votes after the close of the election portal shall be done in the presence of candidates' agents between 23 and 25 March 2027.

## 10. Certificate of return and oath of office
The winner shall be presented with a certificate of return and sworn in as First Vice President on the first day of the forthcoming conference in Ondo State, 2027.

Signed: ESV. Peter Ngobar, FNIVS, RSV, Chairman, Electoral Committee; ESV. Abubakar Ibrahim, MNIVS, RSV, Secretary, Electoral Committee.$$,
'published', '2026-11-22 00:00+01', true, 1
from e
where not exists (select 1 from notices n where n.election_id = e.election_id and n.kind = 'guideline');

with e as (select e.id as election_id, e.organisation_id from elections e join organisations o on o.id = e.organisation_id
           where o.slug = 'niesv' and e.slug = '1vp-by-election-2027')
insert into notices (organisation_id, election_id, kind, title, body, state, sort_order)
select organisation_id, election_id, 'faq', v.title, v.body, 'draft', v.ord
from e, (values
  ('How do I sign in?',
   'Select "Member sign-in", enter your membership number and surname, and we will send a one-time code to the email address on your NIESV membership record. The code expires after 10 minutes.', 1),
  ('I did not receive my code. What should I do?',
   'Check your spam or junk folder and wait a minute before requesting a new code. If your email address on the membership record is wrong or out of date, contact the Electoral Committee. The Committee must approve any change to your contact details.', 2),
  ('Who can obtain a nomination form?',
   'Only professional financial members who meet the eligibility criteria in the guidelines can obtain a nomination form. If the portal says you are not eligible and you believe this is wrong, contact the Electoral Committee.', 3),
  ('Can I fill the nomination form online?',
   'Yes. You can complete the form online, or download a pre-filled PDF copy with your unique serial number. Submission opens on the date shown in the timetable.', 4),
  ('Will anyone see how I voted?',
   'No. The voting system stores your ballot separately from your identity. Officials can see that you have voted, but not how you voted.', 5)
) as v(title, body, ord)
where not exists (select 1 from notices n where n.election_id = e.election_id and n.kind = 'faq');
