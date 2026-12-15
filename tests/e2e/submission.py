# R1 journeys: candidate uploads and submits; sponsor and co-sponsor confirm; Committee sees it.
import re, json, subprocess
from playwright.sync_api import sync_playwright
B = "http://localhost:3100"; DB = "postgres://postgres@localhost/election_test?host=/tmp"
fails = []
def ok(c, m): print(("PASS " if c else "FAIL ") + m); (None if c else fails.append(m))
def psql(q): return subprocess.run(["psql", DB, "-Atc", q], capture_output=True, text=True).stdout.strip()
def codes(to): return re.findall(r"\[dev email\] to=" + re.escape(to) + r"[^\n]*\n[^\n]*?(\d{6})", open("/tmp/next.log").read())
def settle(p): p.wait_for_load_state("networkidle"); p.wait_for_timeout(900)
def login(p, no, surname, email):
    p.goto(B + "/login"); p.fill("#membership_no", no); p.fill("#surname", surname); p.click("button[type=submit]"); p.wait_for_url("**/verify**")
    p.wait_for_timeout(800); p.fill("#code", codes(email)[-1]); p.click("button[type=submit]"); p.wait_for_url("**/portal**"); settle(p)

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path="/usr/bin/google-chrome")
    errs = []
    c = b.new_context(viewport={"width": 1280, "height": 900}); p = c.new_page(); p.on("pageerror", lambda e: errs.append(str(e)))
    login(p, "FLC100", "Candidate", "ngozi.c@example.org")
    if "Obtain nomination form" in p.content():
        p.click("button:has-text('Obtain nomination form')"); p.wait_for_url("**/portal/nominations/**"); settle(p)
    else:
        p.click("table >> text=Open"); settle(p)
    fid = p.url.rstrip("/").split("/")[-1].split("?")[0]
    sections = json.loads(psql("select nomination_form->'sections' from elections where slug='1vp-by-election-2027'"))
    data = {}
    for s in sections:
        for f in s["fields"]:
            data[f["key"]] = {"checkbox": True, "number": "10", "select": "Fellow", "email": "someone@example.org", "tel": "+2348000000000"}.get(f["type"], "Test value")
    data.update(sponsor_membership_no="FLS200", cosponsor_membership_no="MX500", agent_membership_no="MA400")
    psql(f"update nomination_forms set draft_data = '{json.dumps(data)}'::jsonb, state='draft' where id='{fid}'")
    p.reload(); settle(p)
    t = p.inner_text("main")
    ok("Submit" in t and "must be a Fellow" in t, "checklist flags the non-Fellow co-sponsor")
    ok("ESV. Bello Sponsor (FLS200, Fellow)" in t, "checklist shows the sponsor's name from the register")
    ok(p.locator("button:has-text('Submit and send')").count() == 0, "no submit button while incomplete")
    # Wrong file type for a photo
    p.set_input_files("#file-candidate_photo", "/tmp/e2efiles/pdf-as-photo.pdf"); p.wait_for_url(re.compile(".*e=upload_photo.*")); settle(p)
    ok("JPG or PNG image" in p.content(), "PDF refused for a photograph")
    for k in ["candidate_photo", "sponsor_photo", "cosponsor_photo", "agent_photo"]:
        p.set_input_files(f"#file-{k}", "/tmp/e2efiles/photo.png"); p.wait_for_url(re.compile(".*ok=uploaded.*")); settle(p)
    p.set_input_files("#file-affidavit", "/tmp/e2efiles/affidavit.pdf"); p.wait_for_url(re.compile(".*ok=uploaded.*")); settle(p)
    ok("Every required document is uploaded" in p.inner_text("main"), "all documents uploaded")
    # Fix co-sponsor via the online form
    p.goto(B + f"/portal/nominations/{fid}/edit"); settle(p)
    p.fill("#f_cosponsor_membership_no", "FLK300"); p.click("button:has-text('Save and close')"); p.wait_for_url(re.compile(f".*/portal/nominations/{fid}\\?ok=saved")); settle(p)
    ok(p.locator("button:has-text('Submit and send')").count() == 1, "submit button appears when all is ticked")
    p.screenshot(path="/tmp/ui/r1-ready.png", full_page=True)
    p.check("input[name=declare]"); p.click("button:has-text('Submit and send')"); settle(p)
    t = p.inner_text("main")
    ok("Waiting for your sponsors" in t and "sent to your sponsor and co-sponsor" in t, "form sent for confirmation")
    ok(p.locator("#file-affidavit").count() == 0, "documents locked while with sponsors")
    log = open("/tmp/next.log").read()
    ok("to=bello.s@example.org" in log and "to=kemi.k@example.org" in log, "sponsors emailed")

    # Sponsor confirms (phone size)
    c2 = b.new_context(viewport={"width": 390, "height": 844}); s = c2.new_page(); s.on("pageerror", lambda e: errs.append(str(e)))
    login(s, "FLS200", "Sponsor", "bello.s@example.org")
    ok("You have been named as a sponsor" in s.content(), "sponsor sees the request on their portal")
    s.click("text=Review the request"); settle(s)
    ok("Test value" in s.inner_text("main") and "Part A" in s.inner_text("main"), "sponsor can read the form")
    s.screenshot(path="/tmp/ui/r1-sponsor.png", full_page=True)
    s.check("input[name=declare]"); s.click("button:has-text('Confirm as sponsor')"); settle(s)
    ok("confirmation has been recorded" in s.content(), "sponsor confirmed")

    # Co-sponsor confirms
    c3 = b.new_context(); k = c3.new_page()
    login(k, "FLK300", "Cosponsor", "kemi.k@example.org"); k.click("text=Review the request"); settle(k)
    k.check("input[name=declare]"); k.click("button:has-text('Confirm as co-sponsor')"); settle(k)
    ok("confirmation has been recorded" in k.content(), "co-sponsor confirmed")

    p.goto(B + f"/portal/nominations/{fid}"); settle(p)
    t = p.inner_text("main")
    ok("Nomination submitted" in t and "Reference" in t, "candidate sees submitted with reference")
    p.screenshot(path="/tmp/ui/r1-submitted.png", full_page=True)
    ok("Nomination received" in open("/tmp/next.log").read(), "acknowledgement emailed")
    # Committee view
    a = b.new_context().new_page()
    a.goto(B + "/admin/login"); a.fill("#email", "owner@example.org"); a.fill("#password", open("/tmp/owner.txt").read()); a.click("button[type=submit]")
    a.wait_for_url("**/admin/verify"); a.wait_for_timeout(500); a.fill("#code", codes("owner@example.org")[-1]); a.click("button[type=submit]"); a.wait_for_url("**/admin"); settle(a)
    a.goto(B + "/admin/nominations"); settle(a)
    ok("Submitted" in a.inner_text("main"), "register shows submitted")
    a.goto(B + f"/admin/nominations/{fid}"); settle(a)
    t = a.inner_text("main")
    ok("Confirmed" in t and "Sworn affidavit" in t and "submitted" in t.lower(), "detail page shows sponsors, documents and history")
    a.screenshot(path="/tmp/ui/r1-admin.png", full_page=True)
    href = a.locator("a:has-text('Open')").first.get_attribute("href")
    r = a.request.get(B + href); ok(r.status == 200 and r.headers["content-type"] in ("image/png", "application/pdf"), "staff can open a document")
    r2 = c2.request.get(B + href); ok(r2.status == 404, "another member cannot open the candidate's document")
    ok(not errs, f"no page errors {errs}")
    b.close()
print("FAILURES:", fails) if fails else print("ALL PASSED")
