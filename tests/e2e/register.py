# R3 journey: owner sets the cut-off, reviews shared contacts, freezes the register, adds an exception;
# a member views the register; the ballot list downloads.
import re
from playwright.sync_api import sync_playwright
B = "http://localhost:3100"
fails = []
def ok(c, m): print(("PASS " if c else "FAIL ") + m); (None if c else fails.append(m))
def codes(to): return re.findall(r"\[dev email\] to=" + re.escape(to) + r"[^\n]*\n[^\n]*?(\d{6})", open("/tmp/next.log").read())
def settle(p): p.wait_for_load_state("networkidle"); p.wait_for_timeout(900)
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path="/usr/bin/google-chrome"); errs = []
    a = b.new_context(viewport={"width": 1280, "height": 900}).new_page(); a.on("pageerror", lambda e: errs.append(str(e)))
    a.goto(B + "/admin/login"); a.fill("#email", "owner@example.org"); a.fill("#password", open("/tmp/owner.txt").read()); a.click("button[type=submit]")
    a.wait_for_url("**/admin/verify"); a.wait_for_timeout(500); a.fill("#code", codes("owner@example.org")[-1]); a.click("button[type=submit]"); a.wait_for_url("**/admin"); settle(a)
    a.click("nav >> text=Register"); settle(a)
    ok("Set the financial-status cut-off date first" in a.inner_text("main"), "freeze blocked without a cut-off")
    a.fill("#cutoff", "2026-12-01T00:00"); a.click("button:has-text('Save settings')"); settle(a)
    ok("Register settings saved" in a.content(), "cut-off saved")
    while a.locator("button:has-text('Mark reviewed')").count():
        a.locator("input[name=note]").first.fill("Checked with the members"); a.locator("button:has-text('Mark reviewed')").first.click(); settle(a)
    ok("not been reviewed" not in a.inner_text("main"), "all shared contacts reviewed")
    a.screenshot(path="/tmp/ui/r3-before.png", full_page=True)
    a.click("button:has-text('Propose the register')"); settle(a)
    ok("proposed for freezing" in a.inner_text("main"), "register proposed")
    a.click("button:has-text('Approve and freeze')"); settle(a)
    ok("The voter register is frozen" in a.content(), "owner froze the register")
    a.fill("#xno", "MX900"); a.select_option("#xaction", "add"); a.fill("#xreason", "Paid before cut-off; receipt seen"); a.click("button:has-text('Request exception')"); settle(a)
    a.click("button:has-text('Approve') >> nth=0"); settle(a)
    ok("Exception approved" in a.content(), "exception approved")
    a.screenshot(path="/tmp/ui/r3-frozen.png", full_page=True)
    r = a.request.get(B + "/api/admin/register.csv"); ok(r.status == 200 and "MX900" in r.text() and "added by exception" in r.text(), "frozen register CSV")
    r = a.request.get(B + "/api/admin/ballot-list.pdf"); ok(r.status == 200 and r.body()[:4] == b"%PDF", "ballot list PDF")
    open("/tmp/ui/ballot-list.pdf", "wb").write(r.body())
    # Member views the register and own status
    m = b.new_context(viewport={"width": 390, "height": 844}).new_page(); m.on("pageerror", lambda e: errs.append(str(e)))
    m.goto(B + "/login"); m.fill("#membership_no", "MX900"); m.fill("#surname", "Unpaid"); m.click("button[type=submit]"); m.wait_for_url("**/verify**"); m.wait_for_timeout(800)
    m.fill("#code", codes("ada.u@example.org")[-1]); m.click("button[type=submit]"); m.wait_for_url("**/portal**"); settle(m)
    ok("final voter register" in m.inner_text("main"), "member told they are on the final register")
    m.click("text=View the voter register"); settle(m)
    t = m.inner_text("main")
    ok("Final register, frozen" in t or "will be published" in t, "register page loads (published or not yet)")
    m.screenshot(path="/tmp/ui/r3-member-register.png", full_page=True)
    anon = b.new_context().new_page(); anon.goto(B + "/register"); settle(anon); ok("/login" in anon.url, "register needs sign-in by default")
    ok(not errs, f"no page errors {errs}")
    b.close()
print("FAILURES:", fails) if fails else print("ALL PASSED")
