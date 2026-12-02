import re, time, subprocess
from playwright.sync_api import sync_playwright
B="http://localhost:3100"
def codes(to): return re.findall(r"\[dev email\] to="+re.escape(to)+r"[^\n]*\n[^\n]*?(\d{6})", open("/tmp/next.log").read())
def code(to, n=1):
    for _ in range(40):
        h=codes(to)
        if len(h)>=n: return h[-1]
        time.sleep(.5)
def settle(pg): pg.wait_for_load_state("networkidle"); time.sleep(.6)
def ok(c,m): print(("PASS " if c else "FAIL ")+m)
def pw(f): return re.search(r"shown once\): (\S+)", open(f).read()).group(1)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    errs=[]
    # Ordinary Member (not a Fellow)
    pg=b.new_page(viewport={"width":390,"height":844}); pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(B+"/"); settle(pg); ok("Nomination forms are for Fellows" in pg.content(), "home says who forms are for")
    pg.goto(B+"/login"); pg.fill("#membership_no","M2001"); pg.fill("#surname","Eze"); pg.click("button[type=submit]"); pg.wait_for_url("**/verify**"); settle(pg)
    ok(pg.locator("button:has-text('Resend code in')").count()==1 and pg.locator("button:has-text('Resend code in')").is_disabled(), "resend button waits before enabling")
    ok("no-reply" in pg.content() or "Check your messages" in pg.content() or "spam" in pg.content(), "code screen explains where to look")
    pg.wait_for_function("!document.querySelector('form[action] button.btn.secondary, button.btn.secondary').disabled", timeout=70000)
    n_before=len(codes("chinedu.eze@example.org"))
    pg.click("button:has-text('Resend code')"); pg.wait_for_url("**resent=1**"); settle(pg)
    ok("A new code is on its way" in pg.content(), "resend confirms a new code")
    new=code("chinedu.eze@example.org", n_before+1); ok(len(codes("chinedu.eze@example.org"))==n_before+1, "a second code was sent")
    pg.fill("#code", new); pg.click("button[type=submit]"); pg.wait_for_url("**/portal"); settle(pg)
    t=pg.inner_text("main")
    ok("You are on the list of financial members, so you can vote" in t, "member sees they can vote")
    ok("open to Fellows only" in t, "member told nominations are for Fellows, without a warning box")
    ok("Obtain nomination form" not in t, "no nomination form offered to a Member")
    ok(pg.locator("header button:has-text('Sign out')").count()==1, "sign out in the header")
    pg.screenshot(path="/tmp/ui/member_portal.png", full_page=True)
    pg.close()
    # Fellow
    pg=b.new_page(viewport={"width":390,"height":844})
    pg.goto(B+"/login"); pg.fill("#membership_no","F1001"); pg.fill("#surname","Okafor"); pg.click("button[type=submit]"); pg.wait_for_url("**/verify**")
    pg.fill("#code", code("adaeze.okafor@example.org")); pg.click("button[type=submit]"); pg.wait_for_url("**/portal"); settle(pg)
    t=pg.inner_text("main"); ok("You can obtain a nomination form" in t and "Nomination forms" in t, "Fellow sees nomination section")
    pg.close()
    # Committee: secretary fixes email and requests a status change; chairman approves
    def staff(email, f):
        c=b.new_context(viewport={"width":1280,"height":900}); s=c.new_page(); s.on("pageerror", lambda e: errs.append(str(e)))
        s.goto(B+"/admin/login"); s.fill("#email",email); s.fill("#password",pw(f)); s.click("button[type=submit]"); s.wait_for_url("**/admin/verify")
        s.fill("#code", code(email)); s.click("button[type=submit]"); s.wait_for_url("**/admin"); settle(s); return s
    sec=staff("sec@example.org","/tmp/sec.txt")
    sec.goto(B+"/admin/members?q=F1004"); settle(sec); sec.click("text=NWOSU"); settle(sec)
    ok("cannot sign in" in sec.content(), "member page warns the member cannot sign in")
    sec.fill("#email","ifeoma.nwosu@example.org"); sec.fill("#reason","Member emailed the Committee on 2 Dec"); sec.click("button:has-text('Save contact details')"); settle(sec)
    ok("Contact details updated" in sec.content(), "contact details saved")
    ok("Email: (none) to ifeoma.nwosu@example.org" in sec.inner_text("main"), "history shows the change")
    sec.fill("#freason","Removed from financial list of 2 Dec"); sec.click("button:has-text('Request change')"); settle(sec)
    ok("Another Committee member must approve" in sec.content(), "secretary cannot approve own request")
    member_url=sec.url.split("?")[0]
    sec.screenshot(path="/tmp/ui/member_admin.png", full_page=True)
    ch=staff("chair@example.org","/tmp/chair.txt")
    ch.goto(B+"/admin/members"); settle(ch); ok("awaiting approval" in ch.content(), "chairman sees pending change on members page")
    ch.click("button:has-text('Approve')"); settle(ch); ok("Change approved and applied" in ch.content(), "chairman approves")
    ch.goto(member_url); settle(ch); ok("currently not financial" in ch.inner_text("main") or "Financial\nNo" in ch.inner_text("main"), "record now not financial")
    ok(not errs, "no browser errors "+";".join(errs[:2]))
    b.close()
