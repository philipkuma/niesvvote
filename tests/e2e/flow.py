import re, time, sys
from playwright.sync_api import sync_playwright

BASE = "http://localhost:3100"
LOG = "/tmp/next.log"
SHOTS = "/tmp/e2e"

def last_code(to):
    for _ in range(30):
        txt = open(LOG).read()
        hits = re.findall(r"\[dev email\] to=" + re.escape(to) + r"[^\n]*\n[^\n]*?(\d{6})", txt)
        if hits: return hits[-1]
        time.sleep(0.5)
    raise SystemExit("no code for " + to)

def settle(page):
    page.wait_for_load_state("networkidle"); time.sleep(0.4)

def click(page, sel):
    page.click(sel); settle(page)

def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond: check.failed = True
check.failed = False

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    errors = []
    ctx = b.new_context(viewport={"width": 390, "height": 844})
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))

    pg.goto(BASE + "/"); settle(pg); pg.screenshot(path=f"{SHOTS}/01-home-mobile.png", full_page=True)
    check("Election timetable" in pg.content(), "home shows timetable")
    check(pg.locator("text=Pending Committee confirmation").count() >= 3, "conflicting dates are flagged")
    click(pg, "text=Read the guidelines"); pg.wait_for_url("**/notices/**"); settle(pg); check("ELIGIBILITY" in pg.content().upper(), "guidelines notice renders")
    pg.goto(BASE + "/help"); check("Help content will appear" in pg.content(), "draft FAQs are not public")

    # Wrong details
    pg.goto(BASE + "/login"); pg.fill("#membership_no", "F/1001"); pg.fill("#surname", "Wrong"); click(pg, "button[type=submit]")
    check("could not match" in pg.content(), "unknown member gets a fixed message")
    # Spoofed URL text is not rendered
    pg.goto(BASE + "/portal?e=Call%200800%20to%20verify"); check("Call 0800" not in pg.content(), "URL text never rendered (redirected to login)")

    # Non-financial member
    pg.goto(BASE + "/login"); pg.fill("#membership_no", "f/1003"); pg.fill("#surname", "bello"); click(pg, "button[type=submit]")
    pg.fill("#code", last_code("halima.bello@example.org")); click(pg, "button[type=submit]")
    check("not shown as financial" in pg.content().lower() or "not show you as a professional financial member" in pg.content(), "non-financial member is blocked with a reason")
    pg.screenshot(path=f"{SHOTS}/02-blocked.png", full_page=True)
    ctx.clear_cookies()

    # Eligible member, wrong code then right code
    pg.goto(BASE + "/login"); pg.fill("#membership_no", "F/1001"); pg.fill("#surname", "Okafor"); click(pg, "button[type=submit]")
    check("a***@e***.org" in pg.content(), "masked destination shown")
    pg.fill("#code", "000000" if last_code("adaeze.okafor@example.org") != "000000" else "111111"); click(pg, "button[type=submit]")
    check("not correct" in pg.content(), "wrong code rejected")
    pg.fill("#code", last_code("adaeze.okafor@example.org")); click(pg, "button[type=submit]")
    check("Welcome" in pg.content(), "member signed in")
    pg.screenshot(path=f"{SHOTS}/03-portal.png", full_page=True)

    pg.check("input[value=online]"); click(pg, "text=Obtain nomination form"); pg.wait_for_url("**/portal/nominations/**"); settle(pg)
    check("NIESV-2027-" in pg.content(), "form requested with serial")
    check("Awaiting fee" in pg.content() or "awaiting fee" in pg.content().lower(), "form held for fee")
    pg.fill("#payer_name", "Adaeze Okafor"); pg.fill("#bank_reference", "TRF-998877"); pg.fill("#paid_on", "2026-11-24")
    open("/tmp/e2e/receipt.pdf", "wb").write(b"%PDF-1.4\n% demo receipt\n")
    pg.set_input_files("#proof", "/tmp/e2e/receipt.pdf"); click(pg, "text=Submit payment proof")
    check("payment details have been received" in pg.content(), "fee proof submitted")
    pg.screenshot(path=f"{SHOTS}/04-fee-submitted.png", full_page=True)
    form_url = pg.url.split("?")[0]

    # Committee: editor tries to approve own notice; approver verifies fee and publishes FAQ
    staff = b.new_context(viewport={"width": 1200, "height": 900}); sp = staff.new_page()
    sp.on("pageerror", lambda e: errors.append(str(e)))
    def staff_login(email, pw):
        staff.clear_cookies()
        sp.goto(BASE + "/admin/login"); sp.fill("#email", email); sp.fill("#password", pw); click(sp, "button[type=submit]")
        sp.fill("#code", last_code(email)); click(sp, "button[type=submit]")
    sp.goto(BASE + "/admin/login"); sp.fill("#email", "editor@example.org"); sp.fill("#password", "nope"); click(sp, "button[type=submit]")
    check("not correct" in sp.content(), "bad staff password rejected")
    staff_login("editor@example.org", sys.argv[1])
    check("Committee dashboard" in sp.content(), "editor signed in with password + email code")
    sp.screenshot(path=f"{SHOTS}/05-admin-dashboard.png", full_page=True)
    sp.goto(BASE + "/admin/notices"); click(sp, "text=How do I sign in?"); click(sp, "text=Send for approval")
    check("Sent for approval" in sp.content(), "editor sent FAQ for approval")
    sp.goto(BASE + "/admin/fees"); check("Verify payment" not in sp.content(), "editor cannot decide fees")

    staff_login("approver@example.org", sys.argv[2])
    sp.goto(BASE + "/admin/notices"); click(sp, "text=How do I sign in?"); click(sp, "text=Approve and publish")
    check("Published" in sp.content(), "second person published FAQ")
    sp.goto(BASE + "/admin/fees"); sp.screenshot(path=f"{SHOTS}/06-fee-queue.png", full_page=True)
    sp.fill("input[name=note]", "Matched bank statement"); click(sp, "text=Verify payment")
    check("Payment verified" in sp.content(), "approver verified the fee")
    sp.goto(BASE + "/admin/nominations"); check("NIESV-2027-" in sp.content(), "issuance register lists the form")
    r = sp.request.get(BASE + "/api/admin/nominations.csv"); check(r.status == 200 and "serial_no" in r.text(), "CSV export works for staff")
    sp.goto(BASE + "/admin/audit"); check("Hash chain intact" in sp.content(), "audit chain intact")
    sp.screenshot(path=f"{SHOTS}/07-audit.png", full_page=True)

    # Back to member: form released, fill draft, download PDF
    pg.goto(form_url); check("Start the form" in pg.content(), "member sees released form")
    click(pg, "text=Start the form"); pg.fill("#f_year_elected_fellow", "2009"); pg.check("#f_decl_financial"); click(pg, "text=Save draft")
    check("Draft saved" in pg.content(), "draft saved")
    pg.screenshot(path=f"{SHOTS}/08-draft.png", full_page=True)
    r = pg.request.get(form_url.replace("/portal/nominations/", "/api/nominations/") + "/pdf")
    check(r.status == 200 and r.body()[:4] == b"%PDF", "member downloads PDF")
    open(f"{SHOTS}/nomination.pdf", "wb").write(r.body())
    pg.goto(BASE + "/help"); check("How do I sign in?" in pg.content(), "approved FAQ now public")

    # Access control
    anon = b.new_context().new_page()
    check(anon.request.get(form_url.replace("/portal/nominations/", "/api/nominations/") + "/pdf", max_redirects=0).status in (302, 307), "anonymous PDF access redirected")
    check(anon.request.get(BASE + "/api/admin/nominations.csv").status == 403, "anonymous CSV export forbidden")
    check(pg.request.get(BASE + "/api/admin/nominations.csv").status == 403, "member cannot export register")
    check(not errors, "no client-side errors " + "; ".join(errors[:3]))
    b.close()
print("FAILED" if check.failed else "ALL PASSED")
