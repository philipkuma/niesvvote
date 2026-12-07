# R2 journeys: owner records an emailed nomination, screens and publishes the provisional list; candidate answers a
# clarification; claims log; consequential office; a candidate withdraws.
import re, subprocess
from playwright.sync_api import sync_playwright
B = "http://localhost:3100"; DB = "postgres://postgres@localhost/election_test?host=/tmp"
fails = []
def ok(c, m): print(("PASS " if c else "FAIL ") + m); (None if c else fails.append(m))
def psql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True).stdout.strip()
def codes(to): return re.findall(r"\[dev email\] to=" + re.escape(to) + r"[^\n]*\n[^\n]*?(\d{6})", open("/tmp/next.log").read())
def settle(p): p.wait_for_load_state("networkidle"); p.wait_for_timeout(900)
def member(b, no, sn, em):
    p = b.new_context().new_page(); p.goto(B + "/login"); p.fill("#membership_no", no); p.fill("#surname", sn); p.click("button[type=submit]"); p.wait_for_url("**/verify**")
    p.wait_for_timeout(800); p.fill("#code", codes(em)[-1]); p.click("button[type=submit]"); p.wait_for_url("**/portal**"); settle(p); return p

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path="/usr/bin/google-chrome"); errs = []
    a = b.new_context(viewport={"width": 1280, "height": 900}).new_page(); a.on("pageerror", lambda e: errs.append(str(e)))
    a.goto(B + "/admin/login"); a.fill("#email", "owner@example.org"); a.fill("#password", open("/tmp/owner.txt").read()); a.click("button[type=submit]")
    a.wait_for_url("**/admin/verify"); a.wait_for_timeout(500); a.fill("#code", codes("owner@example.org")[-1]); a.click("button[type=submit]"); a.wait_for_url("**/admin"); settle(a)

    # Record an emailed nomination
    a.click("nav >> text=Screening"); settle(a); a.click("text=Record a nomination received by email"); settle(a)
    a.fill("#member_no", "FLE600"); a.fill("#received_at", "2026-12-07T09:30"); a.fill("#sponsor_no", "FLS200"); a.fill("#cosponsor_no", "MA400"); a.fill("#agent_no", "MA400")
    a.set_input_files("#file_signed_form", "/tmp/e2efiles/affidavit.pdf"); a.click("button:has-text('Record nomination')"); settle(a)
    ok("must be a Fellow" in a.inner_text("main") and "/record" in a.url, "problems block recording until acknowledged")
    a.fill("#member_no", "FLE600"); a.fill("#received_at", "2026-12-07T09:30"); a.fill("#sponsor_no", "FLS200"); a.fill("#cosponsor_no", "FLK300"); a.fill("#agent_no", "MA400")
    a.set_input_files("#file_signed_form", "/tmp/e2efiles/affidavit.pdf"); a.click("button:has-text('Record nomination')"); settle(a)
    ok("Nomination recorded from email" in a.content(), "emailed nomination recorded")
    ok("By email, recorded by the Committee" in a.inner_text("main"), "detail page shows it came by email")
    a.select_option("select[name=kind]", "affidavit"); a.set_input_files("#emailed-doc", "/tmp/e2efiles/affidavit.pdf"); a.click("button:has-text('Add document from the email')"); settle(a)
    ok("Document added" in a.content(), "staff add a document from the email")

    # Screen the portal-submitted nomination (FLC100) as owner
    fid = psql("select f.id from nomination_forms f join members m on m.id=f.member_id where m.membership_no='FLC100'")
    a.goto(B + f"/admin/nominations/{fid}"); settle(a)
    ok("Portal check:" in a.inner_text("main"), "checklist shows portal checks")
    a.click("summary:has-text('Ask the candidate')"); a.fill("#question", "How many years have you served on Council?"); a.click("button:has-text('Send to candidate')"); settle(a)
    ok("Clarification requested" in a.content(), "clarification requested")
    c = member(b, "FLC100", "Candidate", "ngozi.c@example.org")
    c.goto(B + f"/portal/nominations/{fid}"); settle(c)
    ok("Questions from the Electoral Committee" in c.inner_text("main"), "candidate sees the question")
    c.fill("textarea[name=response]", "Seven continuous years."); c.click("button:has-text('Send response')"); settle(c)
    ok("Your response has been sent" in c.content(), "candidate answered")
    a.reload(); settle(a)
    ok("Seven continuous years." in a.inner_text("main"), "Committee sees the answer")
    for radio in a.locator("fieldset input[type=radio][value=met]").all():
        name = radio.get_attribute("name")
        if not a.locator(f"input[name='{name}']:checked").count(): radio.check()
    a.check("input[name=recommendation][value=eligible]"); a.fill("#reason", "Meets every requirement; tenure confirmed by clarification.")
    a.click("button:has-text('Record recommendation')"); settle(a)
    ok("Recommendation recorded" in a.content(), "recommendation recorded")
    a.click("button:has-text('Approve: eligible')"); settle(a)
    ok("Screening decision approved" in a.content() and "Decision: eligible" in a.inner_text("main"), "owner approved own recommendation")
    a.screenshot(path="/tmp/ui/r2-screened.png", full_page=True)

    # Provisional list
    a.goto(B + "/admin/screening"); settle(a)
    ok("Eligible" in a.inner_text("main"), "queue shows the decision")
    a.click("button:has-text('Prepare provisional list')"); settle(a)
    ok("provisional list is published" in a.content(), "owner published the provisional list")
    a.screenshot(path="/tmp/ui/r2-screening.png", full_page=True)
    pub = b.new_context().new_page(); pub.goto(B + "/notices"); settle(pub)
    pub.click("text=Provisional list of candidates"); settle(pub)
    t = pub.inner_text("main")
    ok("FLC100" in t and pub.locator("table").count() >= 1, "public notice shows the list as a table")
    pub.screenshot(path="/tmp/ui/r2-public-list.png", full_page=True)

    # Claims log
    a.goto(B + "/admin/cases/new"); settle(a)
    a.select_option("#nomination_form_id", fid); a.fill("#claimant_name", "A. Member"); a.fill("#claimant_no", "FLS200"); a.fill("#subject", "Council tenure")
    a.fill("#summary", "Claims the candidate has not served five years on Council."); a.set_input_files("#file", "/tmp/e2efiles/affidavit.pdf"); a.click("button:has-text('Log case')"); settle(a)
    ok("Case logged" in a.content() and "Email as received" in a.inner_text("main"), "claim logged with the email")
    a.select_option("#outcome", "dismissed"); a.fill("#ruling", "Council records confirm seven years."); a.click("button:has-text('Record ruling')"); settle(a)
    a.click("button:has-text('Approve ruling')"); settle(a)
    ok("Ruling approved" in a.content(), "owner approved ruling")
    a.screenshot(path="/tmp/ui/r2-case.png", full_page=True)

    # Consequential office
    a.goto(B + "/admin/offices"); settle(a)
    a.fill("#title", "National Council member (consequential)"); a.fill("#opens", "2026-12-07T00:00"); a.fill("#closes", "2027-01-20T23:59"); a.click("button:has-text('Add office')"); settle(a)
    ok("Office added" in a.content() and "Consequential" in a.inner_text("main"), "consequential office added")

    # Withdrawal by a candidate
    w = member(b, "FLW700", "Withdrawer", "wale.w@example.org")
    w.click("button:has-text('Obtain nomination form') >> nth=0"); w.wait_for_url("**/portal/nominations/**"); settle(w)
    w.click("summary:has-text('Withdraw this nomination')"); w.fill("#wconfirm", "withdraw please"); w.click("button:has-text('Withdraw my nomination')"); settle(w)
    ok("Type WITHDRAW" in w.content(), "withdrawal needs the confirmation word")
    w.click("summary:has-text('Withdraw this nomination')"); w.fill("#wconfirm", "WITHDRAW"); w.click("button:has-text('Withdraw my nomination')"); settle(w)
    ok("has been withdrawn" in w.content(), "candidate withdrew")
    ok(not errs, f"no page errors {errs}")
    b.close()
print("FAILURES:", fails) if fails else print("ALL PASSED")
