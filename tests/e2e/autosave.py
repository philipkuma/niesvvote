import re, time, subprocess
from playwright.sync_api import sync_playwright
B="http://localhost:3100"
def code(to, n=1):
    for _ in range(40):
        h=re.findall(r"\[dev email\] to="+re.escape(to)+r"[^\n]*\n[^\n]*?(\d{6})", open("/tmp/next.log").read())
        if len(h)>=n: return h[-1]
        time.sleep(.5)
def settle(pg): pg.wait_for_load_state("networkidle"); time.sleep(.6)
def ok(c,m): print(("PASS " if c else "FAIL ")+m)
def psql(q): return subprocess.run(["psql","-h","/tmp","-U","postgres","election","-tAc",q],capture_output=True,text=True).stdout.strip()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx=b.new_context(viewport={"width":390,"height":844}); pg=ctx.new_page()
    errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(B+"/login"); pg.fill("#membership_no","F1002"); pg.fill("#surname","Adeyemi"); pg.click("button[type=submit]"); pg.wait_for_url("**/verify**")
    pg.fill("#code", code("b.adeyemi@example.org")); pg.click("button[type=submit]"); pg.wait_for_url("**/portal"); settle(pg)
    fid=psql("select f.id from nomination_forms f join members m on m.id=f.member_id where m.membership_no='F1002'")
    if not fid:
        pg.click("button:has-text('Obtain nomination form')"); pg.wait_for_url("**/portal/nominations/**"); settle(pg)
        fid=pg.url.split("?")[0].rsplit("/",1)[1]
    pg.goto(B+"/portal/nominations/"+fid); settle(pg)
    form_url=pg.url.split("?")[0]
    pg.goto(form_url+"/edit"); settle(pg)
    ok("Your answers save automatically" in pg.content(), "status bar shown")
    pg.fill("#f_years_on_grade","14"); pg.fill("#f_address","12 Marina Road, Lagos"); pg.wait_for_function("document.querySelector('.savebar').innerText.includes('All changes saved')", timeout=20000)
    ok("All changes saved" in pg.inner_text(".savebar"), "autosaved after typing: "+pg.inner_text(".savebar"))
    pg.reload(); settle(pg)
    ok(pg.input_value("#f_address")=="12 Marina Road, Lagos", "answer survives reload")
    # end the session server-side, then keep typing
    psql("update sessions set revoked_at=now() where subject_type='member' and revoked_at is null")
    STAMP=str(int(time.time())); pg.fill("#f_profile","Fellow since 2009; past Branch Chairman. "+STAMP); time.sleep(3)
    ok("signed out" in pg.inner_text(".savebar"), "signed-out state shown: "+pg.inner_text(".savebar"))
    href=pg.get_attribute(".savebar a","href"); ok(href and "next=" in href, "sign-in link carries return path")
    pg.click(".savebar a"); settle(pg)
    pg.fill("#membership_no","F1002"); pg.fill("#surname","Adeyemi"); pg.click("button[type=submit]"); pg.wait_for_url("**/verify**")
    pg.fill("#code", code("b.adeyemi@example.org", 2)); pg.click("button[type=submit]"); pg.wait_for_url("**/edit"); settle(pg)
    ok(pg.url.endswith("/edit"), "returned to the form after sign-in")
    ok("not saved to the portal" in pg.content(), "offers to restore answers kept on the device")
    pg.click("text=Restore those answers"); time.sleep(3)
    ok(pg.input_value("#f_profile").startswith("Fellow since 2009"), "restored text in field")
    ok("All changes saved" in pg.inner_text(".savebar"), "restored answers saved")
    ok(STAMP in psql("select draft_data->>'profile' from nomination_forms order by updated_at desc limit 1"), "server has the restored answer")
    # session-ended message for a plain portal visit
    psql("update sessions set revoked_at=now() where subject_type='member' and revoked_at is null")
    pg.goto(B+"/portal"); settle(pg); ok("session ended" in pg.content(), "session-ended message on sign-in page")
    r=pg.request.post(B+f"/api/nominations/{form_url.rsplit('/',1)[1]}/draft", data="{}", headers={"Content-Type":"application/json","Origin":"https://evil.example"})
    ok(r.status==403, "cross-site autosave request refused")
    ok(not errs, "no browser errors "+";".join(errs[:2]))
    b.close()
