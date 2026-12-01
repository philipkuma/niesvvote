# Modular Election Platform: R0

First release for the NIESV by-election into the office of 1st Vice President. It has to be live by **Sunday 29 November 2026**, before nomination forms are issued from 30 November.

The code is multi-tenant from day one: every row carries `organisation_id`, and the tenant is resolved from the request host. Platform administration features (self-service provisioning, templates, cloning) come after March 2027.

## What R0 contains

| Area | What works |
|---|---|
| Public election hub | Timetable with live status and the conflicting dates flagged, notices, the published guidelines, help/FAQ page, contacts, anti-phishing message |
| Member sign-in | Membership number + surname, then a 6-digit one-time code by email or SMS (set per organisation). Codes are HMAC-hashed, single-use, expire in 10 minutes and lock after 5 wrong attempts. Rate limits apply per member and per IP. |
| Nomination form issuance | Configurable mode: `online`, `download_upload` or `both`. Eligibility checks (financial status, grade) block issuance with reasons. Sequential serial numbers (`NIESV-2027-0001`). Issuance follows the window in the timetable, using server time. Consequential offices can have their own window. |
| Online form | Form builder schema (JSON on the election). Fields are pre-filled from the member record. Drafts save as you go and track completeness. Only fields in the schema are stored. |
| PDF form | Pre-filled PDF with the serial number on every page and signature blocks. Every download is counted and audited. |
| Optional nomination fee | `fee.required`, an amount and a gate (`before_issuance` or `before_submission`). The member uploads a bank-transfer receipt; a fee verifier approves or rejects it (a reason is required to reject). Verifying releases the form. |
| Committee admin | Password plus emailed code to sign in. Role-based access. Notices use maker-checker: the author can never approve their own content, publishing a new version supersedes the old one, and withdrawing needs a reason. Fee queue, issuance register with CSV export, audit log viewer. |
| Audit | An append-only `audit_events` table. Database triggers block UPDATE, DELETE and TRUNCATE, and each event is SHA-256 hash-chained to the one before it. The chain is checked on the audit page. One-time codes and passwords are removed from event details before they are written. |
| Member register | CSV upload of the financial members list (template: `membership_id, full_name, email, telephone, category, branch`; the NIESV export headers `MembershipNo, FullName, EmailAddress, Telephone, Category, Branch` are also accepted). Upserts on membership ID, stores telephone numbers exactly as written, can mark members absent from the list as not financial, and reports invalid, duplicate and shared contacts. Every financial-status change goes into `member_status_changes`. Trial runs change nothing. |

Out of scope for R0 (comes in R1 and later): final submission, sponsor/co-sponsor/agent confirmation, uploading signed PDFs, screening, disputes, register publication, and voting.

## Run locally

```bash
cp .env.example .env.local          # set DATABASE_URL and OTP_SECRET (openssl rand -base64 48)
npm install
npm run db:migrate
npm run db:seed:niesv               # NIESV workspace, election, timetable, guidelines, draft FAQs
npm run members:import -- niesv db/sample/members-sample.csv --dry-run
npm run members:import -- niesv db/sample/members-sample.csv
npm run staff:create -- niesv you@example.org "Your Name" org_owner
npm run dev                         # http://localhost:3000, admin at /admin
```

Without `RESEND_API_KEY` or `TERMII_API_KEY`, development mode prints one-time codes to the server log. In production, a missing provider makes sending fail; it never falls back to printing codes.

## Tests

```bash
npm test          # 33 tests against a throwaway database (TEST_DATABASE_URL, default: local election_test)
npm run typecheck
python3 tests/e2e/flow.py <editor-password> <approver-password>   # browser walk-through against `npm run dev -- -p 3100`
```

## Staff roles

| Role | Can |
|---|---|
| `org_owner` | Everything below |
| `election_admin` | Edit content, view registers and the audit log |
| `content_editor` | Draft notices and send them for approval |
| `content_approver` | Approve, return or withdraw notices (never ones they wrote) |
| `fee_verifier` | Verify or reject fee payments |
| `auditor` | Read the audit log, fee queue and registers |
| `reviewer`, `register_officer`, `returning_officer` | Reserved for R1 to R4 |

For the NIESV deployment, give `content_editor` and `content_approver` to different people so maker-checker means something.

## Production: Vercel + Supabase

The NIESV production database is the Supabase project `niesv-election-portal` (London, eu-west-2). Migrations 001-003, the NIESV setup and the private `private-uploads` bucket are already applied. Every table has RLS enabled with no policies and no grants to `anon`/`authenticated`, so Supabase's public APIs expose nothing. The app connects server-side only.

Vercel environment variables (Production):

| Variable | Value |
|---|---|
| `DATABASE_URL` | Supabase → Connect → **Transaction pooler** URI (port 6543), with the database password |
| `DEFAULT_ORG_SLUG` | `niesv` |
| `OTP_SECRET` | `openssl rand -base64 48` |
| `RESEND_API_KEY` | from Resend |
| `EMAIL_FROM` | `no-reply@contact.niesvvote.org` (a verified Resend domain) |
| `STORAGE_DRIVER` | `supabase` |
| `SUPABASE_URL` | `https://owyiibobrqfxhdsmfqas.supabase.co` |
| `SUPABASE_SECRET_KEY` | Supabase → Project Settings → API keys → **secret** key |
| `STORAGE_BUCKET` | `private-uploads` |
| `TRUST_PROXY` | `1` (Vercel sets X-Forwarded-For) |

`vercel.json` pins functions to London (`lhr1`), next to the database. New migrations: apply them in the Supabase SQL editor (or `npm run db:migrate` with the direct connection string), and record each in `schema_migrations`.

Members are loaded through **Admin → Members → Upload** (trial run first). Staff accounts are created with `npm run staff:create` or SQL; each person changes their temporary password at **Admin → Change password**.

## Layout

```
db/migrations/      schema (plain SQL, applied in order)
db/seed/            NIESV workspace and content
db/sample/          sample member CSV (fictional)
scripts/            migrate, import-members, create-staff
src/lib/            domain logic (auth, OTP, nominations, notices, audit, storage, PDF)
src/app/            pages and server actions (public hub, /login, /portal, /admin)
tests/              vitest suites and the browser walk-through
```
