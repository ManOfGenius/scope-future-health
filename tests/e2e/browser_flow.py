import asyncio
from playwright.async_api import async_playwright
URL = "file://" + str(__import__("pathlib").Path(__file__).resolve().parents[2] / "web/dist/scope.html") + ""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**({"executable_path": "/usr/bin/google-chrome", "args": ["--no-sandbox"]} if __import__("os").path.exists("/usr/bin/google-chrome") else {}))
        errs = []
        for scheme, w, h in (("light", 1360, 900), ("dark", 1360, 900), ("dark", 400, 860)):
            ctx = await b.new_context(viewport={"width": w, "height": h}, color_scheme=scheme)
            pg = await ctx.new_page()
            pg.on("console", lambda m: errs.append(f"{m.type}: {m.text}") if m.type == "error" and "TUNNEL" not in m.text else None)
            pg.on("pageerror", lambda e: errs.append(f"pageerror: {e}"))
            await pg.goto(URL, wait_until="domcontentloaded"); await pg.wait_for_selector("html[data-ready]"); await pg.wait_for_timeout(300)
            for v in ("home", "try", "evidence", "overview", "worklist", "family", "family-app", "safeguards", "outcomes", "governance", "docs", "docs-technical"):
                await pg.evaluate(f"location.hash='{v}'"); await pg.wait_for_timeout(250)
                if await pg.evaluate("document.documentElement.scrollWidth > innerWidth + 1"): errs.append(f"overflow {v} {w}")
                if v in ("home", "family-app"): await pg.screenshot(path=f"/tmp/scope-shots-s-{v}-{scheme}-{w}.png", full_page=True)
            if w > 500 and scheme == "light":
                # theme toggle
                await pg.evaluate("location.hash='home'"); await pg.wait_for_timeout(200)
                await pg.click("#themebtn"); await pg.wait_for_timeout(200)
                print("theme after toggle:", await pg.evaluate("document.documentElement.dataset.theme"), await pg.inner_text("#themebtn"))
                await pg.screenshot(path="/tmp/scope-shots-s-home-toggled-dark.png")
                await pg.click("#themebtn"); await pg.wait_for_timeout(100)
                # family app flow
                await pg.evaluate("location.hash='family-app'"); await pg.wait_for_timeout(300)
                # default policy: WhatsApp shows a content-free notice, no clinic, date or invite options
                chat = await pg.inner_text("#fa-chat")
                clinic = await pg.evaluate("__scope.clinicOf(__scope.HH[__scope.FA.hh])")
                strict_ok = clinic not in chat and await pg.evaluate("document.querySelectorAll('#fa-chat .qr button').length") == 1
                print("strict WhatsApp notice content-free:", strict_ok)
                if not strict_ok: errs.append("strict WhatsApp mode leaks detail")
                await pg.select_option("#fa-policy", "exception"); await pg.wait_for_timeout(150)
                await pg.click("#fa-chat .qr button[data-r='1']"); await pg.wait_for_timeout(150)
                await pg.click("#fa-chat .qr button[data-alt='0']"); await pg.wait_for_timeout(150)
                await pg.click("#fa-chat .fa-open >> nth=-1"); await pg.wait_for_timeout(150)
                await pg.click("#fa-login"); await pg.wait_for_timeout(150)
                await pg.click("#fa-phone [data-mem]"); await pg.wait_for_timeout(150)
                await pg.screenshot(path="/tmp/scope-shots-s-fa-member.png")
                await pg.click("#fa-phone [data-scr='choices']"); await pg.wait_for_timeout(150)
                tg = await pg.evaluate("[...document.querySelectorAll('#fa-phone .tog input:not(:disabled)')].map(i=>i.id)")
                await pg.click(f"label:has(#{tg[1]})"); await pg.wait_for_timeout(150)
                for st in (1, 2, 3):
                    await pg.click(f"[data-stage='{st}']"); await pg.wait_for_timeout(120)
                await pg.click("#fa-phone [data-ui='ar']"); await pg.wait_for_timeout(150)
                has_letter = await pg.evaluate("!!document.querySelector(\"#fa-phone [data-scr='letter']\")")
                if has_letter:
                    await pg.click("#fa-phone [data-scr='letter']"); await pg.wait_for_timeout(150)
                    s = await pg.query_selector("#fa-send")
                    if s: await s.click(); await pg.wait_for_timeout(150)
                print("letter tab:", has_letter, "chat bubbles:", await pg.evaluate("document.querySelectorAll('#fa-chat .bubble, #fa-chat .reply').length"),
                      "sync note:", await pg.evaluate("!!document.querySelector('.fa-side .sync')"))
                await pg.screenshot(path="/tmp/scope-shots-s-fa-flow-ar.png", full_page=True)
                # graceful degradation: failed model gate -> rules-only ranking, scores withheld
                await pg.evaluate("location.hash='safeguards'"); await pg.wait_for_timeout(200)
                await pg.click("#sg-gate"); await pg.wait_for_timeout(150)
                await pg.evaluate("location.hash='worklist'"); await pg.wait_for_timeout(250)
                ro = await pg.evaluate("document.querySelectorAll('#v-worklist .conf').length && [...document.querySelectorAll('#v-worklist .conf')].every(e => e.textContent === 'Rules only')")
                banner = await pg.evaluate("!!document.querySelector('#v-worklist .alert')")
                print("rules-only fallback:", ro, "banner:", banner)
                if not (ro and banner): errs.append("fallback not shown")
                await pg.screenshot(path="/tmp/scope-shots-s-fallback.png")
                await pg.evaluate("location.hash='safeguards'"); await pg.wait_for_timeout(200)
                await pg.click("#sg-gate"); await pg.wait_for_timeout(150)
                # Try it: a user acts on data. Example household -> person approves -> family confirms in Tagalog -> visit closes the gaps
                await pg.evaluate("location.hash='try'"); await pg.wait_for_timeout(300)
                await pg.select_option("#tr-example", "toddler"); await pg.wait_for_timeout(200)
                gaps0 = await pg.evaluate("__scope.sbEval(__scope.TRY.hh, __scope.TRY.members).members.reduce((s, r) => s + r.gaps.length, 0)")
                ref = await pg.evaluate("__scope.sbEval(__scope.TRY.hh, __scope.TRY.members).members[1].gaps.some(g => g.rule === 'WCV-MCHAT-REF')")
                await pg.fill('[data-m="0"][data-k="first"]', "Test"); await pg.wait_for_timeout(400)   # typing recalculates
                await pg.click("#tr-approve"); await pg.wait_for_timeout(150)
                notice = await pg.inner_text("#tr-inv .phone")
                tl_ok = "ADPHC Family Health" in notice and "Buksan" in notice and "M-CHAT" not in notice   # Tagalog, content-free
                await pg.click('[data-tr-r="0"]'); await pg.wait_for_timeout(150)
                sels = pg.locator(".tr-out"); n = await sels.count()
                for i in range(n):
                    opts = await sels.nth(i).locator("option").all_text_contents()
                    await sels.nth(i).select_option("Referred" if "Referred" in opts else "Completed")
                await pg.check("#tr-attest"); await pg.click("#tr-sign"); await pg.wait_for_timeout(300)
                gaps1 = await pg.evaluate("__scope.sbEval(__scope.TRY.hh, __scope.TRY.members).members.reduce((s, r) => s + r.gaps.length, 0)")
                fhir = await pg.evaluate("!!document.querySelector('#tr-visit pre') && document.querySelector('#tr-visit pre').textContent.includes('Encounter')")
                # import: a malformed file is refused, a valid one is cleaned and loaded
                bad = await pg.evaluate("(() => { try { __scope.cleanImport({members: []}); return false } catch (e) { return true } })()")
                good = await pg.evaluate("__scope.cleanImport({household: {insurance: 'Basic', lang: 'Klingon'}, members: [{first: '<b>x</b>', age: 50}]}).hh.lang === 'English'")
                print("try-it: gaps", gaps0, "->", gaps1, "M-CHAT referral flagged:", ref, "Tagalog content-free notice:", tl_ok, "FHIR:", fhir, "import guards:", bad and good)
                if not (gaps0 > 0 and gaps1 < gaps0 and ref and tl_ok and fhir and bad and good): errs.append("try-it flow")
                await pg.screenshot(path="/tmp/scope-shots-s-try-after.png", full_page=True)
            await ctx.close()
        await b.close()
        print("ERRORS:", errs)
asyncio.run(main())
