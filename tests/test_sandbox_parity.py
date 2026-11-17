"""
The "Try it" workspace scores households in the browser with a JavaScript port of the engine (web/sandbox.js).
This test feeds the raw synthetic records through that port and checks it gives what engine/engine.py gave:
the same care gaps (rule, status, days), the same risk and interval, attendance probability and priority.

People with a genetic cascade or early-CBC item are skipped: those need a consented relative's genomic result,
which test households never have. Needs Chromium and Playwright; skipped otherwise.
"""
import json
from pathlib import Path
import pytest

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "web" / "dist" / "scope.html"
pw = pytest.importorskip("playwright.sync_api")


def households():
    raw = json.loads((ROOT / "data" / "population.json").read_text())
    people = {p["id"]: p for p in raw["people"]}
    out = []
    for h in raw["households"]:
        members = []
        for pid in h["members"]:
            p = dict(people[pid])
            n = int(pid[1:])
            # the engine simulates two missing records from the id; the port takes them as fields
            p["mchat_referral_done"] = not (n * 7 % 10 < 4)
            p["anaemia_evaluated"] = not (n % 3 == 0)
            members.append(p)
        hh = {k: h[k] for k in ("region", "insurance", "lang", "group", "dist_km", "shift_work", "consang", "housing")}
        hh["consent"] = {}
        out.append({"hh": hh, "members": members})
    return out


def test_browser_port_matches_engine():
    if not DIST.exists():
        pytest.skip("build the web app first (python3 web/build.py)")
    scope = json.loads((ROOT / "data" / "scope.json").read_text())
    with pw.sync_playwright() as p:
        try:
            b = p.chromium.launch()
        except Exception as e:  # no browser in this environment
            pytest.skip(f"no Chromium: {e}")
        pg = b.new_page()
        pg.goto(DIST.as_uri())
        pg.wait_for_selector("html[data-ready]")
        res = pg.evaluate("""hhs => hhs.map(x => __scope.sbEval(x.hh, x.members).members.map(r => ({
            gaps: r.gaps.map(g => [g.rule, g.status, g.days]), score: r.score && [r.score.risk, r.score.lo, r.score.hi],
            p_attend: r.p_attend, priority: r.priority, confidence: r.confidence})))""", households())
        b.close()

    checked = mism = 0
    report = []
    for x, rows in zip(households(), res):
        for p, r in zip(x["members"], rows):
            ref = scope["people"][p["id"]]
            if any(g["r"].startswith("CASCADE") or g["r"] == "EARLY-CBC" for g in ref["gaps"]):
                continue
            checked += 1
            want = sorted((g["r"], g["s"], g["d"]) for g in ref["gaps"])
            got = sorted(tuple(g) for g in r["gaps"])
            ok = want == got and abs(r["p_attend"] - ref["p_attend"]) < 1e-3 and abs(r["priority"] - ref["priority"]) < 2e-2
            if ref["score"]:
                s = ref["score"]
                ok = ok and abs(r["score"][0] - s["risk"]) < 1e-3 and abs(r["score"][1] - s["lo"]) < 3e-3 and abs(r["score"][2] - s["hi"]) < 3e-3
            ok = ok and r["confidence"] == ref["confidence"]
            if not ok:
                mism += 1
                if len(report) < 5:
                    report.append((p["id"], want, got, r["score"], ref["score"] and [ref["score"]["risk"], ref["score"]["lo"], ref["score"]["hi"]],
                                   r["priority"], ref["priority"], r["confidence"], ref["confidence"]))
    assert checked > 5000
    assert mism == 0, f"{mism} of {checked} differ, e.g. {report}"
