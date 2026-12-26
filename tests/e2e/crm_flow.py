import sys
from playwright.sync_api import sync_playwright
f = str(__import__("pathlib").Path(__file__).resolve().parents[2] / "web/dist/scope-crm.html")
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    pg = b.new_page(viewport={"width":1280,"height":900}); errs=[]
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("file://"+f+"#try"); pg.wait_for_selector("html[data-ready]"); pg.wait_for_timeout(400)
    res = {}
    for ex, lang_word in [("htn","Mehmet"),("dm","Samuel")]:
        pg.select_option("#tr-example", ex); pg.wait_for_timeout(300)
        g0 = pg.evaluate("__scope.sbEval(__scope.TRY.hh, __scope.TRY.members).members.map(r=>r.gaps.map(g=>g.rule))")
        pg.click("#tr-approve"); pg.wait_for_timeout(200)
        notice = pg.inner_text("#tr-inv .phone")
        pg.click('[data-tr-r="0"]'); pg.wait_for_timeout(200)
        for inp, v in [("egfr","52"),("uacr","120"),("sbp","148"),("hba1c","6.1")]:
            for el in pg.query_selector_all(f'.tr-meas[data-key$="|{inp}"]'): el.fill(v)
        sels = pg.locator(".tr-out")
        for i in range(sels.count()):
            opts = sels.nth(i).locator("option").all_text_contents()
            sels.nth(i).select_option(opts[1])
        pg.check("#tr-attest"); pg.click("#tr-sign", timeout=5000); pg.wait_for_timeout(400)
        g1 = pg.evaluate("__scope.sbEval(__scope.TRY.hh, __scope.TRY.members).members.map(r=>r.gaps.map(g=>g.rule))")
        fhir = pg.evaluate("(document.querySelector('#tr-visit pre')||{}).textContent||''")
        print(ex, g0, "->", g1, "| notice:", notice.replace("\n"," ")[:160], "| LOINC:", [c for c in ["98979-8","9318-7","8480-6","4548-4","Chronic kidney"] if c in fhir])
        pg.screenshot(path=f"/tmp/crmflow_{ex}.jpg", type="jpeg", quality=65, full_page=True)
    print("errors", errs[:3]); b.close()
