/* ================= TRY IT: a test household, scored live in the browser =================
   The same guideline rules and models as engine/engine.py, ported to the browser so a user can act on data:
   enter or import a household -> care gaps and risk with reasons -> a person decides -> invitation in a chosen
   language -> the clinician records the visit and the gaps close because the record changed.
   Nothing typed here leaves the page or is stored. tests/test_sandbox_parity.py checks this port against the engine. */
const RK = D.rules, TODAY = D.today;
const isoDays = (a, b) => Math.round((new Date(a + "T12:00:00") - new Date(b + "T12:00:00")) / 864e5);
const BUCKET = {lt1: 180, "1to2": 545, "2to3": 910, gt3: 1460};          // representative days since, for "last done" choices
const BUCKET_LABEL = [["never", "Never"], ["lt1", "Within 1 year"], ["1to2", "1–2 years ago"], ["2to3", "2–3 years ago"], ["gt3", "More than 3 years ago"]];
function dsOf(v) { if (v == null || v === "" || v === "never" || v === false) return null; if (v in BUCKET) return BUCKET[v]; return isoDays(TODAY, String(v)); }
function bucketOf(v) { const d = dsOf(v); return d == null ? "never" : d < 365 ? "lt1" : d < 730 ? "1to2" : d < 1095 ? "2to3" : "gt3"; }
const fmtM = v => v < 24 ? `${v} m` : (v % 12 === 0 ? `${v / 12} y` : `${(v / 12).toFixed(1)} y`);
const VAXI = Object.fromEntries(RK.vax.map(v => [v.id, v]));
const ADULT_KEY = {"IF-CORE": "last_ifhas", "IF-CRC": "last_fit", "IF-MAMMO": "last_mammo", "IF-CERV": "last_cerv", "IF-FUNDUS": "last_fundus", "IF-DEXA": "last_dexa", "IF-MOCA": "last_moca", "LDCT": "last_ldct"};
const VAX_FU = "Catch-up dose at the next visit; record in the immunisation registry";

function sbChildGaps(p) {
  const gaps = [], m = p.age * 12, infant = [];
  for (const vid of p.vax_missing || []) {
    const v = VAXI[vid]; if (!v || v.due_m > m) continue;
    const late = m - v.due_m - RK.vax_grace[v.due_m];
    if (v.due_m <= 18 && m >= 24) { infant.push(v.label.replace(" vaccines", "")); continue; }
    let vacc = v.vaccines; if (m > 8) vacc = vacc.replace(", rotavirus", "");
    gaps.push({rule: "VAX", item: `${v.label}: ${vacc}`, status: late > 0 ? "overdue" : "due", days: Math.trunc(Math.max(0, late) * 30.4), source: RK.vax_source, vax: [vid], followup: VAX_FU});
  }
  if (infant.length) gaps.push({rule: "VAX", item: "Catch-up review: infant doses missing (" + infant.join(", ") + "); give only what the catch-up schedule allows at this age",
    status: "overdue", days: 0, source: RK.vax_source, vax: (p.vax_missing || []).filter(id => VAXI[id] && VAXI[id].due_m <= 18), followup: VAX_FU});
  if (m >= 84 && m < 216) {
    const ds = dsOf(p.last_school_exam);
    if (ds == null || ds > 365) gaps.push({rule: "SCH-ANNUAL", item: "Annual school health check: growth, vision, hearing, scoliosis, dental, wellbeing", status: "overdue",
      days: Math.trunc((ds || 730) - 365), source: RK.school_source, followup: "Coordinate with the school nurse; refer abnormal findings to primary care"});
  }
  if (m >= 84) return gaps;
  const att = new Set(p.wcv_attended || []), A = RK.wcv_ages, G = RK.wcv_grace;
  const missed = A.filter(v => v + G[v] <= m && !att.has(v));
  const nxt = A.find(v => v > m - 0.01 && !att.has(v) && v + G[v] > m);
  const lm = missed.length ? missed[missed.length - 1] : null;
  if (lm != null && m - lm < 14) gaps.push({rule: "WCV-VISIT", item: `Well-Child Visit (${fmtM(lm)}) overdue`, status: "overdue", days: Math.trunc((m - lm - G[lm]) * 30.4), source: "WCV Appendix 1 schedule", visit: lm});
  else if (nxt !== undefined && nxt - m <= 2) gaps.push({rule: "WCV-VISIT", item: `Well-Child Visit (${fmtM(nxt)}) due`, status: "due", days: Math.trunc((nxt - m) * 30.4), source: "WCV Appendix 1 schedule", visit: nxt});
  const seen = list => list.some(v => att.has(v) && v <= m);
  for (const r of RK.child) {
    if (!(r.age_from_m <= m && m < r.age_to_m + 6)) continue;
    let done = false;
    if (r.id === "WCV-MCHAT-18") done = p.mchat18 != null || p.mchat24 != null;
    else if (r.id === "WCV-MCHAT-24") done = p.mchat24 != null || m < 24;
    else if (r.id === "WCV-CBC-12") done = !!p.cbc_done;
    else if (r.id === "WCV-HEAR") done = seen([48, 60, 72]) || m < 49;
    else if (r.id === "WCV-VISION3" || r.id === "WCV-BP") done = seen([36, 48, 60, 72]) || m < 37;
    else if (r.id === "WCV-ORAL") done = A.some(v => v >= 12 && v <= m && att.has(v) && m - v < 12) || m < 13;
    if (!done) gaps.push({rule: r.id, item: r.item, status: m > r.age_from_m + 3 ? "overdue" : "due",
      days: Math.trunc((r.id === "WCV-ORAL" ? (m - r.age_from_m) % 12 : Math.max(0, m - r.age_from_m)) * 30.4), source: r.source, followup: r.followup});
  }
  const score = p.mchat24 != null ? p.mchat24 : p.mchat18;
  if (score != null && score >= 3 && !p.mchat_referral_done)
    gaps.push({rule: "WCV-MCHAT-REF", item: score >= 8 ? `M-CHAT-R score ${score} (high risk): referral not completed` : `M-CHAT-R score ${score} (moderate): Follow-Up interview and referral not recorded`,
      status: "overdue", days: 45, source: "WCV §3 referral timelines", followup: "Neurodevelopment + speech therapy " + (score >= 8 ? "within 2 weeks" : "within 4 weeks")});
  if (p.hb != null && p.hb < 11 && !p.anaemia_evaluated)
    gaps.push({rule: "WCV-CBC-12", item: `Hb ${p.hb} g/dL — etiologic evaluation not recorded`, status: "overdue", days: 30, source: "WCV §3 Anaemia (Hb < 11 g/dL)", hbEval: true});
  return gaps;
}

function sbAdultGaps(p, hh) {
  const gaps = [], a = p.age;
  if (!(a >= 18 && a <= 75)) return gaps;
  if (hh.insurance !== "Thiqa") {
    if (!p.last_employer_check || p.last_employer_check === "never") gaps.push({rule: "PATHWAY-GAP", item: "No funded comprehensive screening pathway (non-Thiqa)", status: "system", days: 0,
      source: "IFHAS eligibility is Thiqa 18-75; route to insurer/employer check or ADPHC community campaign"});
    return gaps;
  }
  for (const r of RK.adult) {
    const [lo, hi] = r.age;
    if (!(lo <= a && a <= hi)) continue;
    if (r.sex !== "any" && r.sex !== p.sex) continue;
    if (r.requires === "tobacco" && p.smoke === "none") continue;
    const ds = dsOf(p[ADULT_KEY[r.id]]), lim = r.interval_y * 365;
    if (ds == null || ds > lim) gaps.push({rule: r.id, item: r.item, status: ds == null ? "never" : "overdue", days: ds == null ? 0 : Math.trunc(ds - lim), source: r.source, note: r.risk_note});
  }
  return gaps;
}

function sbFeatures(kind, p, hh, c) {
  if (kind === "adult") {
    const hb = p.hba1c, gen = !!(c.genomic && p.genomic_available);
    return {age_per10: (p.age - 40) / 10, bmi_per5: (p.bmi - 27) / 5, hypertension: +!!p.htn, existing_diabetes: +!!p.t2d_known,
      family_hx_diabetes: +!!p.famhx_t2d_reported, hba1c_prediabetes: +(hb != null && hb >= 5.7 && hb < 6.5), hba1c_missing: +(hb == null),
      tobacco_any: +(p.smoke !== "none"), physically_active: +!!p.active, south_asian_ancestry: +(hh.group === "South Asian"),
      fh_variant: +(gen && !!(p.variants || {}).FH), genomic_not_available: +!gen};
  }
  if (kind === "child") {
    const m = p.age * 12, mc = p.mchat24 != null ? p.mchat24 : p.mchat18, fam = !!c.family_link;
    return {preterm: +!!p.preterm, male: +(p.sex === "M"), consanguinity: +(fam && !!hh.consang), family_hx_developmental: +(fam && !!p.famhx_dev),
      high_screen_time: +(!!c.social && !!p.screen_time_high), mchat_positive: +(mc != null && mc >= 3), mchat_missing_after_18m: +(mc == null && m >= 18),
      family_data_not_shared: +!fam};
  }
  const soc = !!c.social;
  return {non_arabic_english_language: CRM ? +!!hh.interpreter : +!["Arabic", "English"].includes(hh.lang), distance_per10km: soc ? hh.dist_km / 10 : 0.8,
    shift_work: +(soc && !!hh.shift_work), prior_no_shows: Math.min(p.noshow_hist || 0, 4), is_child: +(p.age < 7), social_data_not_shared: +!soc};
}
function perc(sorted, q) { const pos = (sorted.length - 1) * q / 100, lo = Math.floor(pos), hi = Math.ceil(pos); return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo); }
function sbPredict(m, X, off = 0) {
  const x = m.features.map(k => X[k]);
  let z = m.intercept + off; for (let i = 0; i < x.length; i++) z += m.coef[i] * x[i];
  const bp = (m.boot || []).map(b => { let s = b[b.length - 1] + off; for (let i = 0; i < x.length; i++) s += b[i] * x[i]; return sig(s); }).sort((a, b) => a - b);
  const contrib = m.features.map((k, i) => [m.labels[i], m.coef[i] * (x[i] - m.means[i]), k, x[i]]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const r = sig(z);
  return {risk: r, lo: bp.length ? perc(bp, 5) : r, hi: bp.length ? perc(bp, 95) : r, contrib};
}
function sbOffset(p, hh) {
  const band = p.age < 40 ? "Adult 18-39" : p.age < 65 ? "Adult 40-64" : "Adult 65+", o = M.adult.offsets || {};
  return [["Life stage", band], ["Nationality group", hh.group], ["Region", hh.region]].reduce((s, [d, v]) => s + ((o[d] || {})[v] || 0), 0);
}

// One person, as the engine scores them: rules first, then the model may add a risk-based pathway, then priority.
function sbPerson(p0, hh) {
  const p = {...p0}, c = {genomic: false, family_link: true, social: true, outreach: true, ...(hh.consent || {}), ...(p0.consent || {})};
  const gaps = (p.age < 18 ? sbChildGaps(p) : CRM ? sbCrmGaps(p) : sbAdultGaps(p, hh)).filter(g => !(p.declined || []).includes(g.rule));
  let score = null;
  const kind = p.age >= 18 ? "adult" : p.age >= 0.5 && p.age < 7 ? "child" : null;
  if (kind) {
    const m = M[kind], pr = sbPredict(m, sbFeatures(kind, p, hh, c), kind === "adult" ? sbOffset(p, hh) : 0);
    score = {model: kind, risk: pr.risk, lo: pr.lo, hi: pr.hi, rr: Math.round(pr.risk / m.prevalence * 100) / 100,   // rounded as in the engine
      factors: pr.contrib.filter(t => Math.abs(t[1]) > .05).slice(0, 4), all: pr.contrib};
  }
  const kscore = CRM ? ckdScore(p) : null;
  const eng = sbPredict(M.engage, sbFeatures("engage", p, hh, c));
  const pe = eng.risk, barriers = eng.contrib.filter(t => t[1] < -.05).slice(0, 3);
  const dom = CRM && p.age >= 18 ? [p.hba1c != null, dsOf(p.last_kidney_test) != null, p.sbp != null, !!c.family_link, !!c.social]
    : p.age >= 18 ? [p.hba1c != null, !!(c.genomic && p.genomic_available), !!c.family_link, !!c.social, !!(p.last_ifhas && p.last_ifhas !== "never" || p.last_employer_check && p.last_employer_check !== "never")]
    : [!!(p.wcv_attended || []).length, !!(c.genomic && p.genomic_available), !!c.family_link, !!c.social, (p.mchat18 != null || p.mchat24 != null || p.age < 1.5)];
  const comp = dom.filter(Boolean).length / dom.length, width = score ? score.hi - score.lo : 0;
  let confidence = comp < .4 ? "insufficient data" : comp >= .8 && width < .12 ? "high" : comp >= .6 ? "medium" : "low";
  const useModel = score && MODEL_GATE.ok;
  if (useModel && p.age >= 18 && p.age <= 75 && !p.t2d_known && score.rr >= 2.2 && (CRM || hh.insurance === "Thiqa") && !p.dpp_referred && !(p.declined || []).includes("DPP"))
    gaps.push({rule: "DPP", item: "Diabetes prevention programme (confirm with HbA1c)", status: "risk-based", days: 0, source: "Population prioritisation — clinician confirms", fromModel: true});
  if (useModel && score.model === "child" && score.rr >= 2.0 && p.age < 6 && !p.dev_review_done && !(p.declined || []).includes("DEV-PRIORITY"))
    gaps.push({rule: "DEV-PRIORITY", item: "Priority developmental surveillance at next WCV", status: "risk-based", days: 0, source: "WCV §3 Development (warning signs, Appendix 6)", fromModel: true});
  if (CRM && kscore && MODEL_GATE.ok && !crmRiskGroup(p) && kscore.risk >= CKD_CUT && !gaps.some(g => g.rule.startsWith("CKD")) && !p.ckd_risk_done
      && (dsOf(p.last_kidney_test) == null || dsOf(p.last_kidney_test) > 365) && !(p.declined || []).includes("CKD-RISK"))
    gaps.push({rule: "CKD-RISK", item: "Kidney check (eGFR and UACR) advised by the risk model: outside the guideline's risk groups", status: "risk-based", days: 0, source: CRM_SRC.risk, fromModel: true,
      followup: "Abnormal result: repeat within 3 months to confirm"});
  if (score && !MODEL_GATE.ok) confidence = "rules only";
  const need = gaps.reduce((s, g) => s + ((CRM && CRM_W[g.rule]) || D.gap_weight[g.rule] || 1) * (g.status === "overdue" ? 1.3 : 1), 0);
  let rr = useModel ? Math.min(score.rr, 4) : 1;
  if (gaps.some(g => g.rule === "WCV-MCHAT-REF")) rr = Math.max(rr, 3);
  if (CRM && kscore && MODEL_GATE.ok) rr = Math.max(rr, Math.min(kscore.rr, 4));
  const parts = [need, .5 + .5 * rr, .6 + (1 - pe)];
  return {p, c, gaps, score, kscore, p_attend: pe, barriers, completeness: comp, confidence, priority: c.outreach ? parts[0] * parts[1] * parts[2] : 0, parts};
}
function sbEval(hh, members) { const res = members.map(p => sbPerson(p, hh)); return {members: res, priority: res.reduce((s, r) => s + r.priority, 0)}; }

/* ---------- examples: three test households ---------- */
const TRY_EXAMPLES = {
  family: {label: "Test family A (Emirati, Thiqa, Al Ain)", household: {region: "Al Ain", insurance: "Thiqa", lang: "Arabic", group: "Emirati", dist_km: 9, shift_work: false, consang: true,
      housing: "villa", consent: {family_link: true, social: true, outreach: true}},
    members: [
      {first: "Khalid", role: "father", sex: "M", age: 54, bmi: 31.5, htn: true, t2d_known: false, famhx_t2d_reported: true, hba1c: null, smoke: "shisha", active: false, noshow_hist: 1,
        last_ifhas: "gt3", last_fit: "never", last_fundus: "1to2", last_dexa: "never", last_moca: "never"},
      {first: "Mariam", role: "mother", sex: "F", age: 41, bmi: 28.4, htn: false, t2d_known: false, famhx_t2d_reported: true, hba1c: 5.9, smoke: "none", active: true, noshow_hist: 0,
        last_ifhas: "2to3", last_fit: "never", last_mammo: "never", last_cerv: "1to2", last_fundus: "never", last_dexa: "never"},
      {first: "Zayed", role: "child", sex: "M", age: 20 / 12, preterm: true, wcv_attended: [1, 2, 4, 6, 9, 12, 15], vax_missing: ["VAX-18M"], mchat18: null, mchat24: null, cbc_done: false, hb: null,
        famhx_dev: false, screen_time_high: true, noshow_hist: 1},
      {first: "Hessa", role: "child", sex: "F", age: 4.5, wcv_attended: [1, 2, 4, 6, 9, 12, 15, 18, 24, 30, 36], vax_missing: [], mchat18: 1, mchat24: 0, cbc_done: true, hb: 11.8, noshow_hist: 0}]},
  worker: {label: "Test household B (South Asian, Basic insurance, shift work)", household: {region: "Abu Dhabi City", insurance: "Basic", lang: "Bengali", group: "South Asian", dist_km: 22,
      shift_work: true, consang: false, housing: "labour accommodation", consent: {family_link: true, social: true, outreach: true}},
    members: [{first: "Rafiq", role: "self", sex: "M", age: 46, bmi: 26.1, htn: true, t2d_known: false, famhx_t2d_reported: true, hba1c: null, smoke: "cigarette", active: false, noshow_hist: 2, last_employer_check: null}]},
  toddler: {label: "Test family C (Filipino, Enhanced insurance, Tagalog)", household: {region: "Abu Dhabi City", insurance: "Enhanced", lang: "Tagalog", group: "Filipino", dist_km: 6,
      shift_work: true, consang: false, housing: "apartment", consent: {family_link: true, social: true, outreach: true}},
    members: [
      {first: "Liza", role: "mother", sex: "F", age: 34, bmi: 24.2, htn: false, t2d_known: false, famhx_t2d_reported: false, hba1c: null, smoke: "none", active: true, noshow_hist: 0, last_employer_check: "lt1"},
      {first: "Paolo", role: "child", sex: "M", age: 26 / 12, wcv_attended: [1, 2, 4, 6, 9, 12, 15, 18], vax_missing: [], mchat18: 5, mchat24: null, mchat_referral_done: false, cbc_done: true, hb: 10.4, noshow_hist: 0},
      {first: "Bea", role: "child", sex: "F", age: 7.4, wcv_attended: [1, 2, 4, 6, 9, 12, 15, 18, 24, 36, 48, 60, 72], vax_missing: ["VAX-G1"], last_school_exam: "never", noshow_hist: 0}]},
};
const ROLES = ["father", "mother", "grandmother", "grandfather", "child", "self"];
const HH_DEFAULT = {label: "Test household", region: "Abu Dhabi City", insurance: "Thiqa", lang: "Arabic", group: "Emirati", dist_km: 10, shift_work: false, consang: false, housing: "apartment",
  consent: {family_link: true, social: true, outreach: true}};
function newMember(kind) {
  if (CRM && kind !== "child") return crmNewAdult();
  if (kind === "child") return {first: "Child", role: "child", sex: "F", age: 1.5, wcv_attended: RK.wcv_ages.filter(v => v <= 18), vax_missing: [], mchat18: null, mchat24: null, cbc_done: false, hb: null, noshow_hist: 0};
  return {first: "Adult", role: "self", sex: "F", age: 40, bmi: 27, htn: false, t2d_known: false, famhx_t2d_reported: false, hba1c: null, smoke: "none", active: true, noshow_hist: 0, last_ifhas: "never"};
}

/* ---------- import: accept the same JSON shape the page exports, and nothing else ---------- */
function cleanImport(o) {
  if (!o || typeof o !== "object" || !Array.isArray(o.members)) throw new Error("Expected an object with a \"members\" list.");
  if (o.members.length < 1 || o.members.length > 12) throw new Error("A test household has 1 to 12 members.");
  const h = {...HH_DEFAULT, ...(o.household || {})};
  const pick = (v, list, d) => list.includes(v) ? v : d;
  const hh = {label: String(h.label || "Imported household").slice(0, 60), clinic: String(h.clinic || "Family Health Centre (demo)").slice(0, 60), region: pick(h.region, ["Abu Dhabi City", "Al Ain", "Al Dhafra"], "Abu Dhabi City"),
    insurance: pick(h.insurance, ["Thiqa", "Enhanced", "Basic"], "Thiqa"), lang: pick(h.lang, Object.keys(CRM ? CRM_LANGS : LANGS), "English"),
    group: pick(h.group, ["Emirati", "Arab expat", "South Asian", "Filipino", "Western/other"], "Western/other"), dist_km: Math.min(200, Math.max(0, +h.dist_km || 0)),
    shift_work: !!h.shift_work, consang: !!h.consang, housing: pick(h.housing, ["villa", "apartment", "labour accommodation"], "apartment"),
    consent: {family_link: (h.consent || {}).family_link !== false, social: (h.consent || {}).social !== false, outreach: (h.consent || {}).outreach !== false}};
  const num = (v, lo, hi) => v == null || v === "" || isNaN(+v) ? null : Math.min(hi, Math.max(lo, +v));
  const last = v => v == null || v === "" || v === "never" ? "never" : v in BUCKET ? v : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : "never";
  const members = o.members.map((m, i) => {
    const age = num(m.age, 0, 100) ?? 30, x = {first: String(m.first || `Member ${i + 1}`).slice(0, 30), role: pick(m.role, ROLES, age < 18 ? "child" : "self"), sex: m.sex === "M" ? "M" : "F", age, noshow_hist: num(m.noshow_hist, 0, 10) || 0};
    if (age < 18) Object.assign(x, {wcv_attended: (Array.isArray(m.wcv_attended) ? m.wcv_attended : []).map(Number).filter(v => RK.wcv_ages.includes(v)),
      vax_missing: (Array.isArray(m.vax_missing) ? m.vax_missing : []).filter(v => VAXI[v]), mchat18: num(m.mchat18, 0, 20), mchat24: num(m.mchat24, 0, 20),
      mchat_referral_done: !!m.mchat_referral_done, cbc_done: !!m.cbc_done, hb: num(m.hb, 3, 20), anaemia_evaluated: !!m.anaemia_evaluated, preterm: !!m.preterm,
      famhx_dev: !!m.famhx_dev, screen_time_high: !!m.screen_time_high, last_school_exam: last(m.last_school_exam)});
    else Object.assign(x, {bmi: num(m.bmi, 12, 70) ?? 27, htn: !!m.htn, t2d_known: !!m.t2d_known, famhx_t2d_reported: !!m.famhx_t2d_reported, hba1c: num(m.hba1c, 3, 20),
      smoke: pick(m.smoke, ["none", "cigarette", "shisha", "medwakh"], "none"), active: m.active !== false,
      sbp: num(m.sbp, 70, 260), bp_med: !!m.bp_med, prediabetes_told: !!m.prediabetes_told, cvd: !!m.cvd, hf: !!m.hf, egfr: num(m.egfr, 3, 150), uacr: num(m.uacr, 0, 5000),
      ckd_confirmed: !!m.ckd_confirmed, last_kidney_test: last(m.last_kidney_test), last_employer_check: last(m.last_employer_check) === "never" ? null : last(m.last_employer_check),
      ...Object.fromEntries(Object.values(ADULT_KEY).map(k => [k, last(m[k])]))});
    return x;
  });
  return {hh, members};
}
function exportJSON() {
  const strip = m => Object.fromEntries(Object.entries(m).filter(([k, v]) => !k.startsWith("_") && v != null && !(Array.isArray(v) && !v.length && k !== "wcv_attended" && k !== "vax_missing")));
  return JSON.stringify({household: TRY.hh, members: TRY.members.map(strip)}, null, 1);
}

/* ---------- invitation text in seven languages ---------- */
const PLAIN7 = {   // order: en, ar, ur, hi, ml, fil, bn
  "VAX": ["Vaccines due under the national schedule", "تطعيمات مستحقة وفق البرنامج الوطني", "قومی شیڈول کے مطابق واجب الادا ویکسین", "राष्ट्रीय कार्यक्रम के अनुसार देय टीके", "ദേശീയ ഷെഡ്യൂൾ പ്രകാരം നൽകേണ്ട വാക്സിനുകൾ", "Mga bakunang dapat nang ibigay ayon sa pambansang iskedyul", "জাতীয় সূচি অনুযায়ী বাকি টিকা"],
  "SCH-ANNUAL": ["Yearly school health check", "الفحص الصحي المدرسي السنوي", "اسکول کا سالانہ طبی معائنہ", "वार्षिक स्कूल स्वास्थ्य जाँच", "വാർഷിക സ്കൂൾ ആരോഗ്യ പരിശോധന", "Taunang pagsusuri ng kalusugan sa paaralan", "বার্ষিক স্কুল স্বাস্থ্য পরীক্ষা"],
  "WCV-VISIT": ["Routine child check: growth, development and vaccines", "فحص الطفل الدوري: النمو والتطور والتطعيمات", "بچے کا معمول کا معائنہ: نشوونما، ترقی اور ویکسین", "बच्चे की नियमित जाँच: वृद्धि, विकास और टीके", "കുട്ടിയുടെ പതിവ് പരിശോധന: വളർച്ച, വികാസം, വാക്സിനുകൾ", "Regular na check-up ng bata: paglaki, pag-unlad at bakuna", "শিশুর নিয়মিত পরীক্ষা: বৃদ্ধি, বিকাশ ও টিকা"],
  "WCV-MCHAT-18": ["Development questionnaire for toddlers", "استبيان نمو الطفل في سن مبكرة", "چھوٹے بچوں کی نشوونما کا سوالنامہ", "छोटे बच्चों के विकास की प्रश्नावली", "കൊച്ചുകുട്ടികളുടെ വികാസ ചോദ്യാവലി", "Talatanungan sa pag-unlad ng batang paslit", "ছোট শিশুর বিকাশ বিষয়ক প্রশ্নাবলি"],
  "WCV-MCHAT-REF": ["Follow-up appointment with a child development team", "موعد متابعة مع فريق نمو الطفل", "بچوں کی نشوونما کی ٹیم کے ساتھ فالو اپ ملاقات", "बाल विकास टीम के साथ फ़ॉलो-अप अपॉइंटमेंट", "ശിശു വികാസ സംഘവുമായുള്ള തുടർ അപ്പോയിന്റ്മെന്റ്", "Follow-up na appointment sa child development team", "শিশু বিকাশ দলের সঙ্গে ফলো-আপ সাক্ষাৎ"],
  "WCV-CBC-12": ["Small blood test for iron levels", "فحص دم بسيط لمستوى الحديد", "آئرن کی سطح کے لیے خون کا چھوٹا ٹیسٹ", "आयरन स्तर के लिए छोटी रक्त जाँच", "ഇരുമ്പിന്റെ അളവ് അറിയാൻ ചെറിയ രക്തപരിശോധന", "Maliit na pagsusuri ng dugo para sa iron", "আয়রনের মাত্রা জানতে ছোট রক্ত পরীক্ষা"],
  "WCV-HEAR": ["Hearing test", "فحص السمع", "سماعت کا ٹیسٹ", "सुनने की जाँच", "കേൾവി പരിശോധന", "Pagsusuri ng pandinig", "শ্রবণ পরীক্ষা"],
  "WCV-VISION3": ["Eye and vision check", "فحص العين والنظر", "آنکھ اور بینائی کا معائنہ", "आँख और दृष्टि की जाँच", "കണ്ണ്, കാഴ്ച പരിശോധന", "Pagsusuri ng mata at paningin", "চোখ ও দৃষ্টি পরীক্ষা"],
  "WCV-BP": ["Blood pressure check", "قياس ضغط الدم", "بلڈ پریشر کی جانچ", "रक्तचाप की जाँच", "രക്തസമ്മർദ്ദ പരിശോധന", "Pagsukat ng presyon ng dugo", "রক্তচাপ পরীক্ষা"],
  "WCV-ORAL": ["Dental check", "فحص الأسنان", "دانتوں کا معائنہ", "दाँतों की जाँच", "ദന്ത പരിശോധന", "Pagsusuri ng ngipin", "দাঁতের পরীক্ষা"],
  "DEV-PRIORITY": ["Extra time with the doctor about development", "وقت إضافي مع الطبيب لمتابعة النمو", "نشوونما کے بارے میں ڈاکٹر کے ساتھ اضافی وقت", "विकास पर डॉक्टर के साथ अतिरिक्त समय", "വികാസത്തെക്കുറിച്ച് ഡോക്ടറുമായി കൂടുതൽ സമയം", "Dagdag na oras sa doktor tungkol sa pag-unlad", "বিকাশ নিয়ে ডাক্তারের সঙ্গে বাড়তি সময়"],
  "IF-CORE": ["Comprehensive health check (IFHAS)", "الفحص الصحي الشامل (إفحص)", "جامع طبی معائنہ (IFHAS)", "व्यापक स्वास्थ्य जाँच (IFHAS)", "സമഗ്ര ആരോഗ്യ പരിശോധന (IFHAS)", "Komprehensibong health check (IFHAS)", "পূর্ণাঙ্গ স্বাস্থ্য পরীক্ষা (IFHAS)"],
  "IF-CRC": ["Bowel cancer screening", "فحص سرطان القولون", "آنتوں کے کینسر کی اسکریننگ", "आंत्र कैंसर की जाँच", "കുടൽ അർബുദ സ്ക്രീനിംഗ്", "Screening para sa kanser sa bituka", "অন্ত্রের ক্যান্সার স্ক্রিনিং"],
  "IF-MAMMO": ["Breast screening (mammogram)", "فحص الثدي (الماموجرام)", "چھاتی کی اسکریننگ (میموگرام)", "स्तन जाँच (मैमोग्राम)", "സ്തന പരിശോധന (മാമോഗ്രാം)", "Breast screening (mammogram)", "স্তন পরীক্ষা (ম্যামোগ্রাম)"],
  "IF-CERV": ["Cervical screening", "فحص عنق الرحم", "سروائیکل اسکریننگ", "गर्भाशय ग्रीवा की जाँच", "ഗർഭാശയമുഖ സ്ക്രീനിംഗ്", "Cervical screening (Pap/HPV)", "জরায়ুমুখ স্ক্রিনিং"],
  "IF-FUNDUS": ["Eye check (retina)", "فحص شبكية العين", "آنکھ کا معائنہ (ریٹینا)", "आँख की जाँच (रेटिना)", "കണ്ണ് പരിശോധന (റെറ്റിന)", "Pagsusuri ng mata (retina)", "চোখের পরীক্ষা (রেটিনা)"],
  "IF-DEXA": ["Bone strength scan", "فحص كثافة العظام", "ہڈیوں کی مضبوطی کا اسکین", "हड्डियों की मज़बूती का स्कैन", "അസ്ഥി ബല പരിശോധന", "Scan para sa tibay ng buto", "হাড়ের শক্তি পরীক্ষার স্ক্যান"],
  "IF-MOCA": ["Memory check", "فحص الذاكرة", "یادداشت کا معائنہ", "स्मृति जाँच", "ഓർമ്മ പരിശോധന", "Pagsusuri ng memorya", "স্মৃতিশক্তি পরীক্ষা"],
  "LDCT": ["Lung check (low-dose scan)", "فحص الرئة بالأشعة منخفضة الجرعة", "پھیپھڑوں کا معائنہ (کم خوراک اسکین)", "फेफड़ों की जाँच (कम-डोज़ स्कैन)", "ശ്വാസകോശ പരിശോധന (കുറഞ്ഞ ഡോസ് സ്കാൻ)", "Pagsusuri ng baga (low-dose scan)", "ফুসফুস পরীক্ষা (কম মাত্রার স্ক্যান)"],
  "DPP": ["Healthy living programme to prevent diabetes", "برنامج نمط حياة صحي للوقاية من السكري", "ذیابیطس سے بچاؤ کے لیے صحت مند طرزِ زندگی کا پروگرام", "मधुमेह से बचाव के लिए स्वस्थ जीवनशैली कार्यक्रम", "പ്രമേഹം തടയാനുള്ള ആരോഗ്യകരമായ ജീവിതശൈലി പരിപാടി", "Programa ng malusog na pamumuhay para maiwasan ang diabetes", "ডায়াবেটিস প্রতিরোধে স্বাস্থ্যকর জীবনযাপন কর্মসূচি"],
  "PATHWAY-GAP": ["Community health check", "فحص صحي مجتمعي", "کمیونٹی طبی معائنہ", "सामुदायिक स्वास्थ्य जाँच", "കമ്മ്യൂണിറ്റി ആരോഗ്യ പരിശോധന", "Community health check", "কমিউনিটি স্বাস্থ্য পরীক্ষা"],
};
PLAIN7["WCV-MCHAT-24"] = PLAIN7["WCV-MCHAT-18"];
const LIDX7 = {en: 0, ar: 1, ur: 2, hi: 3, ml: 4, fil: 5, bn: 6};
const PLANNED = {en: "Checks planned", ar: "الفحوصات المخططة", ur: "منصوبہ بند معائنے", hi: "निर्धारित जाँचें", ml: "നിശ്ചയിച്ച പരിശോധനകൾ", fil: "Mga nakaplanong pagsusuri", bn: "পরিকল্পিত পরীক্ষাসমূহ"};

function trAudience(hh, members, ev) {
  if (CRM) return members.filter(m => m.age >= 0).length > 1 ? "parent" : "adult";
  if (hh.housing === "labour accommodation" || ev.members.every(r => r.gaps.every(g => g.rule === "PATHWAY-GAP"))) return "community";
  if (hh.group === "Emirati" && members.some(m => m.role.startsWith("grand"))) return "elder";
  return members.some(m => m.age < 18) ? "parent" : "adult";
}
function trContact(members) {
  const by = r => members.find(m => m.role === r && m.age >= 18);
  return (members.some(m => m.age < 18) && by("mother")) || by("self") || by("father") || by("grandmother") || by("grandfather") || members.find(m => m.age >= 18) || members[0];
}
const CRM_STAFF = [{id: "crm-1", name: "Family physician (demo)", role: "Family medicine", languages: ["English", "Türkçe", "Français"]}, {id: "crm-2", name: "Practice nurse (demo)", role: "Nurse", languages: ["English", "Türkçe"]}];
function trClinic(hh) { if (CRM) return {name: hh.clinic || "Family Health Centre (demo)", staff: CRM_STAFF.map(c => c.id)}; return D.clinics.find(c => c.region === hh.region) || D.clinics[0]; }
const staffOf = id => CRM ? CRM_STAFF.find(c => c.id === id) : CLIN[id];
function trSlot(hh, members, shift = 0) {
  // first weekday at least 5 days out, not in an "avoid" period; time chosen around work, school and Ramadan
  const real = new Date().toISOString().slice(0, 10), start = real > TODAY ? real : TODAY;
  let d = new Date(start + "T12:00:00"); d.setDate(d.getDate() + 5);
  const why = [];
  for (let guard = 0; guard < 60; guard++) {
    const iso = d.toISOString().slice(0, 10), dow = d.getDay(), cal = D.calendar.find(c => iso >= c.start && iso <= c.end);
    if (dow === 0 || dow === 6) { d.setDate(d.getDate() + 1); continue; }               // UAE weekend
    if (cal && cal.rule === "avoid") { if (!why.includes(cal.name)) why.push(`Skips ${cal.name}`); d.setDate(d.getDate() + 1); continue; }
    if (shift > 0) { shift--; d.setDate(d.getDate() + 1); continue; }
    let time = "10:00";
    const school = members.some(m => m.age >= 4 && m.age < 18);
    if (cal && cal.rule.startsWith("evening")) { time = "20:30"; why.push("Ramadan: evening session after iftar"); }
    else if (hh.shift_work && hh.consent.social) { time = "17:30"; why.push("Evening slot: a household member works shifts"); }
    else if (school) { time = "15:30"; why.push("After school, so no school day is missed"); }
    else why.push("Morning slot, first one free at the home clinic");
    if (dow === 5 && time === "10:00") { time = "09:00"; why.push("Friday: ends before midday prayer"); }
    return {date: iso, time, why};
  }
  return {date: start, time: "10:00", why};
}

/* ---------- state ---------- */
const TRY = {hh: null, members: [], example: "family", decision: null, holdReason: "", lang: null, reply: null, slotShift: 0, signed: null, outcomes: {}, measures: {}, clin: null, attest: false, log: [], err: "", importOpen: false};
const EXAMPLES = () => CRM ? CRM_EXAMPLES : TRY_EXAMPLES;
function trLoad(key) {
  const ex = EXAMPLES()[key];
  Object.assign(TRY, {hh: JSON.parse(JSON.stringify({...HH_DEFAULT, ...ex.household, label: ex.label})), members: JSON.parse(JSON.stringify(ex.members)), example: key, err: ""});
  trReset(`Loaded ${ex.label}`);
}
function trReset(why) {
  Object.assign(TRY, {decision: null, holdReason: "", lang: null, reply: null, slotShift: 0, signed: null, outcomes: {}, measures: {}, clin: null, attest: false});
  if (why) trLog("Data entry", why, "Test data");
}
function trLog(who, what, purpose) {
  TRY.log.unshift({t: new Date().toLocaleTimeString("en-GB", {hour: "2-digit", minute: "2-digit", second: "2-digit"}), who, what, purpose});
  TRY.log = TRY.log.slice(0, 30);
}
let SYN_RANK = null;
function synRank(pri) {
  if (!SYN_RANK) SYN_RANK = D.households.map(hhPriority).sort((a, b) => b - a);
  let k = 0; while (k < SYN_RANK.length && SYN_RANK[k] > pri) k++;
  return {rank: k + 1, of: SYN_RANK.length + 1, capacity: D.households.filter(h => h.selected).length};
}

/* ---------- editor ---------- */
const opt = (v, cur, label) => `<option value="${esc(v)}" ${String(v) === String(cur) ? "selected" : ""}>${esc(label ?? v)}</option>`;
const fNum = (m, k, label, v, a = "") => `<label class="cvf">${label}<input type="number" data-m="${m}" data-k="${k}" data-t="num" value="${v ?? ""}" ${a}></label>`;
const fChk = (m, k, label, v, t = "bool") => `<label class="cvcheck small"><input type="checkbox" data-m="${m}" data-k="${k}" data-t="${t}" ${v ? "checked" : ""}><span>${label}</span></label>`;
const fSel = (m, k, label, v, opts, struct = false) => `<label class="cvf">${label}<select data-m="${m}" data-k="${k}" data-t="str" ${struct ? "data-struct=1" : ""}>${opts.map(o => Array.isArray(o) ? opt(o[0], v, o[1]) : opt(o, v)).join("")}</select></label>`;
function memberForm(p, i) {
  const m = p.age * 12, y = Math.floor(p.age + 1e-9), mo = Math.round((p.age - y) * 12);
  let body = "";
  if (p.age < 18) {
    const visits = RK.wcv_ages.filter(v => v <= m);
    const vax = RK.vax.filter(v => v.due_m <= m);
    body += visits.length && m < 84 ? `<div class="cvf">Well-Child Visits attended<div class="tr-checks">${visits.map(v => `<label class="cvcheck tiny"><input type="checkbox" data-m="${i}" data-k="wcv_attended" data-t="list" data-v="${v}" ${(p.wcv_attended || []).includes(v) ? "checked" : ""}>${fmtM(v)}</label>`).join("")}</div></div>` : "";
    body += vax.length ? `<div class="cvf">Vaccines received<div class="tr-checks">${vax.map(v => `<label class="cvcheck tiny" title="${esc(v.vaccines)}"><input type="checkbox" data-m="${i}" data-k="vax_missing" data-t="neglist" data-v="${v.id}" ${(p.vax_missing || []).includes(v.id) ? "" : "checked"}>${esc(v.label.replace(" vaccines", "").replace(" vaccine", ""))}</label>`).join("")}</div></div>` : "";
    let f = "";
    if (m >= 16 && m < 36) f += fNum(i, "mchat18", "M-CHAT-R at 18 m (blank = not done)", p.mchat18, 'min="0" max="20" step="1"') + (m >= 24 ? fNum(i, "mchat24", "M-CHAT-R at 24 m (blank = not done)", p.mchat24, 'min="0" max="20" step="1"') : "");
    if (m >= 9 && m < 84) f += fNum(i, "hb", "Last haemoglobin, g/dL (blank = none)", p.hb, 'min="3" max="20" step="0.1"');
    if (m >= 84) f += fSel(i, "last_school_exam", "Last school health check", bucketOf(p.last_school_exam), [["lt1", "Within 12 months"], ["1to2", "More than 12 months ago"], ["never", "Never"]]);
    body += f ? `<div class="cvfields">${f}</div>` : "";
    let c = "";
    if (m >= 9 && m < 84) c += fChk(i, "cbc_done", "Blood count (CBC) done", p.cbc_done);
    const sc = p.mchat24 != null ? p.mchat24 : p.mchat18;
    if (sc != null && sc >= 3) c += fChk(i, "mchat_referral_done", "Referral after the positive M-CHAT completed", p.mchat_referral_done);
    if (p.hb != null && p.hb < 11) c += fChk(i, "anaemia_evaluated", "Anaemia work-up recorded", p.anaemia_evaluated);
    if (p.age < 7) c += fChk(i, "preterm", "Born preterm", p.preterm) + fChk(i, "famhx_dev", "Family history of developmental disorder", p.famhx_dev) + fChk(i, "screen_time_high", "More than 2 h screen time a day", p.screen_time_high);
    body += c ? `<div class="tr-checks">${c}</div>` : "";
  } else if (CRM) {
    body += `<div class="cvfields">${fNum(i, "bmi", "BMI, kg/m²", p.bmi, 'min="12" max="70" step="0.1"')}${fNum(i, "sbp", "Systolic BP, mmHg (blank = not measured)", p.sbp, 'min="70" max="260" step="1"')}
      ${fNum(i, "hba1c", "Last HbA1c, % (blank = none in 3 years)", p.hba1c, 'min="3" max="20" step="0.1"')}${fSel(i, "smoke", "Tobacco", p.smoke, [["none", "None"], ["cigarette", "Smokes"]])}</div>
      <div class="tr-checks">${fChk(i, "htn", "Hypertension", p.htn)}${fChk(i, "bp_med", "On blood-pressure medication", p.bp_med)}${fChk(i, "t2d_known", "Known diabetes", p.t2d_known)}${fChk(i, "prediabetes_told", "Told prediabetes", p.prediabetes_told)}
        ${fChk(i, "cvd", "Heart disease or stroke", p.cvd)}${fChk(i, "hf", "Heart failure", p.hf)}${fChk(i, "famhx_t2d_reported", "Parent or sibling with diabetes", p.famhx_t2d_reported)}${fChk(i, "active", "Physically active", p.active)}</div>
      <div class="cvf">Kidneys<div class="cvfields">${fSel(i, "last_kidney_test", "Last eGFR and UACR test", bucketOf(p.last_kidney_test), BUCKET_LABEL, true)}
        ${fNum(i, "egfr", "Last eGFR, mL/min/1.73 m²", p.egfr, 'min="3" max="150" step="1"')}${fNum(i, "uacr", "Last UACR, mg/g", p.uacr, 'min="0" max="5000" step="1"')}</div>
        <div class="tr-checks">${fChk(i, "ckd_confirmed", "Chronic kidney disease confirmed", p.ckd_confirmed)}</div></div>`;
  } else {
    body += `<div class="cvfields">${fNum(i, "bmi", "BMI, kg/m²", p.bmi, 'min="12" max="70" step="0.1"')}${fNum(i, "hba1c", "Last HbA1c, % (blank = none in 3 years)", p.hba1c, 'min="3" max="20" step="0.1"')}
      ${fSel(i, "smoke", "Tobacco", p.smoke, [["none", "None"], ["cigarette", "Cigarettes"], ["shisha", "Shisha"], ["medwakh", "Medwakh"]], true)}</div>
      <div class="tr-checks">${fChk(i, "htn", "Hypertension", p.htn)}${fChk(i, "t2d_known", "Known diabetes", p.t2d_known)}${fChk(i, "famhx_t2d_reported", "Parent or sibling with diabetes", p.famhx_t2d_reported)}${fChk(i, "active", "Physically active", p.active)}</div>`;
    if (TRY.hh.insurance === "Thiqa") {
      const rules = RK.adult.filter(r => r.age[0] <= p.age && p.age <= r.age[1] && (r.sex === "any" || r.sex === p.sex) && !(r.requires === "tobacco" && p.smoke === "none"));
      body += rules.length ? `<div class="cvf">Last done<div class="cvfields">${rules.map(r => fSel(i, ADULT_KEY[r.id], esc(PLAIN7[r.id][0]), bucketOf(p[ADULT_KEY[r.id]]), BUCKET_LABEL)).join("")}</div></div>` : "";
    } else body += `<div class="tr-checks">${fChk(i, "last_employer_check", "Employer or insurer health check in the last 3 years", !!p.last_employer_check, "bucket")}</div>`;
  }
  return `<fieldset class="cvset tr-member" data-idx="${i}"><legend>${esc(p.first || "Member")} · ${esc(ROLE[p.role] || p.role)}, ${ageTxt(p.age)}</legend>
    <div class="cvfields"><label class="cvf">First name or pseudonym<input type="text" data-m="${i}" data-k="first" data-t="str" value="${esc(p.first)}" maxlength="30"></label>
      ${fSel(i, "role", "Role", p.role, ROLES.map(r => [r, ROLE[r]]))}${fSel(i, "sex", "Sex", p.sex, [["F", "Female"], ["M", "Male"]], true)}
      <div class="cvf">Age<div class="tr-age"><input type="number" aria-label="Years" data-m="${i}" data-t="age-y" value="${y}" min="0" max="100"><span class="tiny muted">y</span>
        <input type="number" aria-label="Months" data-m="${i}" data-t="age-m" value="${mo}" min="0" max="11"><span class="tiny muted">m</span></div></div></div>
    ${body}
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">${fNum(i, "noshow_hist", "Missed appointments before", p.noshow_hist, 'min="0" max="10" step="1" style="max-width:90px"')}
      ${TRY.members.length > 1 ? `<button class="btn ghost tr-del" data-i="${i}" type="button">Remove</button>` : ""}</div></fieldset>`;
}
function trEditor() {
  const h = TRY.hh, el = $("#tr-editor"); if (!el) return;
  el.innerHTML = `
    <div class="panel" style="display:grid;gap:12px">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:end">
        <h3 style="margin:0">1 · Test household</h3>
        <div class="filters"><label>Start from<select id="tr-example">${Object.entries(EXAMPLES()).map(([k, e]) => opt(k, TRY.example, e.label)).join("")}${opt("blank", TRY.example, CRM ? "Empty record" : "Empty household")}</select></label>
          <button class="btn ghost" id="tr-import-btn" type="button">Import or edit JSON</button></div></div>
      ${TRY.importOpen ? `<div class="tr-import"><p class="small">Paste or edit a household as JSON, or load a <code>.json</code> file. It is read in this page only.</p>
        <textarea id="tr-json" rows="10" spellcheck="false" aria-label="Household JSON">${esc(exportJSON())}</textarea>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button class="btn" id="tr-json-apply" type="button">Apply JSON</button>
          <label class="btn ghost" style="cursor:pointer">Load a file<input type="file" id="tr-file" accept=".json,application/json" hidden></label>
          <button class="btn ghost" id="tr-copy" type="button">Copy JSON</button><span class="small" id="tr-json-msg" role="status">${esc(TRY.err)}</span></div></div>` : ""}
      ${CRM ? `<div class="cvfields"><label class="cvf">Clinic name<input type="text" data-m="hh" data-k="clinic" data-t="str" value="${esc(h.clinic || "Family Health Centre (demo)")}" maxlength="60"></label>
        ${fSel("hh", "lang", "Preferred language", h.lang, Object.keys(CRM_LANGS))}${fNum("hh", "dist_km", "Distance to clinic, km", h.dist_km, 'min="0" max="200" step="1"')}</div>
      <div class="tr-checks">${fChk("hh", "shift_work", "Works shifts", h.shift_work)}${fChk("hh", "interpreter", "Needs an interpreter", h.interpreter)}<label class="cvcheck small"><input type="checkbox" data-m="hh" data-k="group" data-t="sa" ${h.group === "South Asian" ? "checked" : ""}><span>South Asian ancestry (diabetes model)</span></label></div>` : `
      <div class="cvfields">
        ${fSel("hh", "region", "Region", h.region, ["Abu Dhabi City", "Al Ain", "Al Dhafra"])}${fSel("hh", "insurance", "Insurance", h.insurance, [["Thiqa", "Thiqa (IFHAS eligible)"], ["Enhanced", "Enhanced"], ["Basic", "Basic"]], true)}
        ${fSel("hh", "lang", "Preferred language", h.lang, Object.keys(LANGS))}${fSel("hh", "group", "Nationality group", h.group, ["Emirati", "Arab expat", "South Asian", "Filipino", "Western/other"])}
        ${fNum("hh", "dist_km", "Distance to clinic, km", h.dist_km, 'min="0" max="200" step="1"')}
        ${fSel("hh", "housing", "Housing", h.housing, [["villa", "Villa"], ["apartment", "Apartment"], ["labour accommodation", "Labour accommodation"]])}</div>
      <div class="tr-checks">${fChk("hh", "shift_work", "Someone works shifts", h.shift_work)}${fChk("hh", "consang", "Parents are related (consanguinity)", h.consang)}</div>`}
      <div class="cvf">Data choices made by the family<div class="consent">${[["family_link", "Family links"], ["social", "Home and work context"], ["outreach", "Invitations"]].map(([k, l]) =>
        `<label class="tog"><input type="checkbox" data-m="hh" data-k="${k}" data-t="consent" ${h.consent[k] ? "checked" : ""}>${l}</label>`).join("")}<span class="tog" style="opacity:.6" title="Genetic results need a consented test from the Emirati Genome Programme; test households have none."><input type="checkbox" disabled>Genetic results</span></div></div>
    </div>
    ${TRY.members.map(memberForm).join("")}
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn ghost" id="tr-add-adult" type="button">+ Add an adult</button><button class="btn ghost" id="tr-add-child" type="button">+ Add a child</button></div>`;
}
function trSet(t) {
  const m = t.dataset.m, k = t.dataset.k, ty = t.dataset.t, o = m === "hh" ? TRY.hh : TRY.members[+m];
  if (!o) return;
  if (ty === "age-y" || ty === "age-m") {
    const card = t.closest(".tr-member"), yy = +card.querySelector('[data-t="age-y"]').value || 0, mm = Math.min(11, +card.querySelector('[data-t="age-m"]').value || 0);
    const was = o.age; o.age = Math.min(100, Math.max(0, yy + mm / 12));
    if ((was < 18) !== (o.age < 18)) Object.assign(o, newMember(o.age < 18 ? "child" : "adult"), {first: o.first, sex: o.sex, age: o.age, role: o.age < 18 ? "child" : "self"});
    return;
  }
  if (ty === "num") o[k] = t.value === "" ? null : +t.value;
  else if (ty === "bool") o[k] = t.checked;
  else if (ty === "bucket") o[k] = t.checked ? "lt1" : null;
  else if (ty === "consent") o.consent[k] = t.checked;
  else if (ty === "sa") o.group = t.checked ? "South Asian" : "Western/other";
  else if (ty === "list") { const v = +t.dataset.v, s = new Set(o[k] || []); t.checked ? s.add(v) : s.delete(v); o[k] = [...s].sort((a, b) => a - b); }
  else if (ty === "neglist") { const v = t.dataset.v, s = new Set(o[k] || []); t.checked ? s.delete(v) : s.add(v); o[k] = [...s]; }
  else o[k] = t.value;
}

/* ---------- findings ---------- */
function trRisk(r) {
  if (!CRM) return trRiskBox(r, r.score);
  const st = r.p.age >= 18 ? kdigo(r.p.egfr, r.p.uacr) : null;
  return trRiskBox(r, r.kscore) + trRiskBox(r, r.score) + (st && (st.abnormal || r.p.ckd_confirmed) ? `<div class="riskbox" style="display:block">${crmHeat(st)}</div>` : "");
}
function trRiskBox(r, s) {
  if (!s) return "";
  if (!MODEL_GATE.ok) return `<div class="riskbox"><div class="small"><b>Rules only.</b> The risk model is switched off because it failed its validation gate; every guideline item above still stands.</div></div>`;
  const m = s.model === "kidney" ? MK : M[s.model], top = Math.max(.6, s.hi * 1.15), X = v => Math.min(100, v / top * 100);
  const mx = Math.max(.3, ...s.factors.map(f => Math.abs(f[1])));
  return `<div class="riskbox"><div><span class="eyebrow">${s.model === "kidney" ? "Chance of silent kidney disease now (eGFR < 60 or UACR ≥ 30)" : s.model === "adult" ? "3-year cardiometabolic risk" : "Developmental concern risk"}</span>
      <div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap"><b style="font-family:var(--f-display);font-size:1.5rem" class="num">${pct(s.risk, 1)}</b>
        <span class="small muted num">90% interval ${pct(s.lo, 1)}–${pct(s.hi, 1)} · ×${s.rr.toFixed(1)} the average</span></div>
      <div class="rscale" aria-hidden="true"><span class="track"></span><span class="iv" style="left:${X(s.lo)}%;width:${X(s.hi) - X(s.lo)}%"></span><span class="avg" style="left:${X(m.prevalence)}%" title="Population average"></span><span class="pt" style="left:${X(s.risk)}%"></span></div>
      <p class="tiny muted">The line marks the population average (${pct(m.prevalence, 1)}). ${confB(r.confidence)}</p></div>
    <div style="display:grid;gap:5px;align-content:start"><span class="eyebrow">Why: what moves this person's score</span>
      ${s.factors.length ? s.factors.map(([l, v, k, x]) => `<div class="factor"><span>${esc(factorText(l, k, x, r.p))}</span><span class="fb"><i style="${v > 0 ? "left:50%" : `right:50%`};width:${Math.abs(v) / mx * 50}%;background:${v > 0 ? "var(--red)" : "var(--good)"}"></i></span></div>`).join("")
        : `<span class="small muted">Close to the average on every input.</span>`}
      <span class="tiny muted"><i style="display:inline-block;width:9px;height:9px;background:var(--red);border-radius:2px"></i> raises · <i style="display:inline-block;width:9px;height:9px;background:var(--good);border-radius:2px"></i> lowers, against the average person</span></div></div>`;
}
function factorText(l, k, x, p) {
  if (k === "age_per10") return `Age ${Math.floor(p.age)}`;
  if (k === "bmi_per5") return `BMI ${p.bmi}`;
  if (k === "sbp_per10") return p.sbp != null ? `Systolic BP ${p.sbp}` : "Systolic BP not measured";
  return x ? l : `${l}: no`;
}
function gapWhen(g) {
  if (!(g.days > 0)) return "";
  if (g.status === "due") return g.rule === "WCV-VISIT" ? ` <span class="muted small">· due within ${g.days} days</span>` : ` <span class="muted small">· in its age window now</span>`;
  return ` <span class="muted small">· late by ${g.days} days</span>`;
}
function trFindings(ev) {
  const h = TRY.hh, rk = CRM ? null : synRank(ev.priority), open = ev.members.reduce((s, r) => s + r.gaps.length, 0);
  const anyLow = ev.members.some(r => ["low", "insufficient data"].includes(r.confidence) && r.gaps.length);
  const sug = !h.consent.outreach ? ["No contact", "The family has turned invitations off. S.C.O.P.E never contacts them; a clinician can still see the gaps at a visit they book themselves."]
    : !open ? ["Nothing to do", "No guideline item is due and no risk-based pathway applies."]
    : anyLow ? ["Review before contact", "Some data are missing, so confidence is low. A nurse should check the record or call the family before any message is sent."]
    : ["Invite to one Family Health Day", `${open} item${open > 1 ? "s" : ""} for ${ev.members.filter(r => r.gaps.length).length} people, booked together.`];
  const BAR = {"Preferred language not Arabic/English": CRM ? "needs an interpreter" : "a language other than Arabic or English", "Distance to clinic": "distance to the clinic", "Shift work": "shift work",
    "Previous missed appointments": "missed appointments before", "Child visit": "young children to bring along", "Social data not shared": "no home or work context shared, so timing is a guess"};
  const barriers = [...new Set(ev.members.flatMap(r => r.barriers.map(b => BAR[b[0]] || b[0])))].slice(0, 3);
  return `
  <div class="panel" style="display:grid;gap:14px">
    <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:end"><h3 style="margin:0">2 · What S.C.O.P.E finds, and why</h3><span class="tiny muted">Recalculated as you type · nothing leaves this page</span></div>
    ${gateBanner()}
    <div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      <div class="kpi"><span class="v num">${open}</span><span class="l">open care gaps in the household</span></div>
      <div class="kpi"><span class="v num">${ev.priority.toFixed(1)}</span><span class="l">priority score (need × risk × barrier)</span></div>
      ${CRM ? (() => { const ks = ev.members.map(r => r.kscore).filter(Boolean).sort((a, b) => b.risk - a.risk)[0];
        return `<div class="kpi"><span class="v num">${ks ? pct(ks.risk, 0) : "–"}</span><span class="l">${ks ? `highest chance of silent kidney disease, ×${ks.rr.toFixed(1)} the average adult` : "no kidney score (confirmed CKD or model off)"}</span></div>`; })() : `<div class="kpi"><span class="v num">${h.consent.outreach && open ? "#" + fmt(rk.rank) : "–"}</span><span class="l">${h.consent.outreach && open ? `of ${fmt(rk.of)} households on this cycle's worklist${rk.rank <= rk.capacity ? ", inside the outreach budget" : ", below the cut for this cycle"}` : "not ranked"}</span></div>`}</div>
    ${barriers.length && h.consent.outreach && open ? `<p class="small"><b>What may stop them coming:</b> ${barriers.map(esc).join("; ")}. The invitation and the time slot adapt to this.</p>` : ""}
    ${ev.members.map(r => `<div class="member">
      <div class="mhead"><span class="nm">${esc(r.p.first || "Member")}</span><span class="small muted">${esc(ROLE[r.p.role] || r.p.role)} · ${ageTxt(r.p.age)} · chance of attending a standard invitation ${pct(r.p_attend)}</span></div>
      ${r.gaps.length ? `<ul class="gaps">${r.gaps.map(g => `<li>${chip(g.status)}<span><b>${esc(g.item)}</b>${gapWhen(g)}</span>
        <span class="src">${g.fromModel ? "Flagged by the risk model, inside a pathway the guideline allows; the clinician confirms. " : "Rule: "}${esc(g.source)}${g.followup ? " · Next step: " + esc(g.followup) : ""}${g.note ? " · " + esc(g.note) : ""}</span></li>`).join("")}</ul>`
        : `<p class="small muted">Up to date: no guideline item due.</p>`}
      ${trRisk(r)}</div>`).join("")}
  </div>
  <div class="panel" style="display:grid;gap:12px">
    <h3 style="margin:0">3 · A person decides</h3>
    <div class="alert watch"><b>Suggested</b><span><b>${esc(sug[0])}.</b> ${esc(sug[1])}</span></div>
    ${TRY.decision ? `<div class="alert ${TRY.decision === "approve" ? "resolved" : "open"}"><b>${{approve: "Approved", hold: "On hold", none: "No contact"}[TRY.decision]}</b><span>${TRY.decision === "approve" ? "Outreach worker approved one Family Health Day invitation." : TRY.decision === "hold" ? "Held for nurse review: " + esc(TRY.holdReason) : "Not contacted: " + esc(TRY.holdReason)} <button class="chatlink" id="tr-undo" type="button">Change decision</button></span></div>`
      : h.consent.outreach && open ? `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end"><button class="btn" id="tr-approve" type="button">Approve the invitation</button>
        <label class="cvf" style="min-width:220px">Or hold or stop, with a reason<select id="tr-reason">${["Check the record first", "Family asked to be called, not messaged", "Recently seen elsewhere", "Clinical reason", "Other"].map(x => opt(x, "", x)).join("")}</select></label>
        <button class="btn ghost" id="tr-hold" type="button">Hold for review</button><button class="btn ghost" id="tr-none" type="button">Do not contact</button></div>` : ""}
    <p class="tiny muted">S.C.O.P.E only proposes. No message is sent and no order is placed without a named person approving it, and every decision goes to the audit trail below.</p>
  </div>`;
}

/* ---------- invitation ---------- */
function trInvitation(ev) {
  if (TRY.decision !== "approve" || !TRY.hh.consent.outreach) return `<div class="panel tr-locked"><h3>4 · Invitation in the family's language</h3><p class="small muted">${TRY.hh.consent.outreach ? "Opens when a person approves the invitation in step 3." : "The family turned invitations off."}</p></div>`;
  const h = TRY.hh, LG = CRM ? CRM_LANGS : LANGS, lang = TRY.lang || LG[h.lang] || "en", li = CRM ? ["en", "tr", "fr", "ar"].indexOf(lang) : LIDX7[lang], t = CRM ? CRM_T[lang] : T[lang], rtl = ["ar", "ur"].includes(lang);
  const PL = CRM ? CRM_PLAIN : PLAIN7, LOC = CRM ? CRM_LOCALE : LOCALE;
  const aud = trAudience(h, TRY.members, ev), cp = trContact(TRY.members), clinic = trClinic(h), slot = trSlot(h, TRY.members, TRY.slotShift);
  const invited = ev.members.filter(r => r.gaps.length);
  const text = fill(t[aud] || t.parent, {name: cp.first, n: invited.length, date: dateTxt(slot.date, LOC[lang]), time: slot.time, clinic: clinic.name});
  const staff = clinic.staff.map(staffOf).filter(Boolean);
  const concordant = staff.find(c => c.languages.includes(h.lang));
  const reply = TRY.reply;
  return `<div class="panel" style="display:grid;gap:14px">
    <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:end"><h3 style="margin:0">4 · Invitation in the family's language</h3>
      <div class="filters"><label>Language<select id="tr-lang">${Object.entries(LG).map(([n, c]) => opt(c, lang, n)).join("")}</select></label></div></div>
    <div class="msg-grid">
      <div style="display:grid;gap:12px;align-content:start">
        <div class="app-card hl"><span class="eyebrow">${CRM ? "Inside the clinic's secure patient portal, after sign-in" : "Inside the UAE PASS mini-app, after sign-in"}</span>
          <div class="lang-${lang}" dir="${rtl ? "rtl" : "ltr"}" lang="${lang}" style="display:grid;gap:8px">
            <p>${esc(text)}</p>
            <b>${esc((CRM ? CRM_PLANNED : PLANNED)[lang])}</b>
            <ul style="margin:0;padding-inline-start:18px">${invited.map(r => `<li>${esc(r.p.first)}: ${esc([...new Set(r.gaps.map(g => (PL[g.rule] || [g.item])[li] || (PL[g.rule] || [g.item])[0]))].join(" · "))}</li>`).join("")}</ul></div></div>
        <dl class="kv"><dt>Audience</dt><dd>${{parent: "Parent, for the whole family", elder: "Elder decision-maker", adult: "Adult, for themself", community: "Community clinic offer"}[aud]} · addressed to ${esc(cp.first)}</dd>
          <dt>Where</dt><dd>${esc(clinic.name)}${CRM ? "" : concordant ? ` · ${esc(concordant.name)} speaks ${esc(h.lang)}` : ` · interpreter booked for ${esc(h.lang)}`}</dd>
          <dt>When</dt><dd>${esc(dateTxt(slot.date))}, ${slot.time}</dd><dt>Why this time</dt><dd>${slot.why.map(esc).join("; ")}</dd>
          <dt>Channel</dt><dd>${CRM ? "SMS or WhatsApp notice with no health content; details only in the clinic's patient portal" : "WhatsApp notice with no health content; details only after UAE PASS sign-in"}</dd></dl>
        <p class="tiny muted">${CRM ? "Templates in English, Turkish, French and Arabic were drafted for the prototype; each health system's language services review them before live use." : "Templates in seven languages were drafted for the prototype; ADPHC language services review every template before live use."}</p></div>
      <div class="phone"><div class="ph-top"><span class="av">${CRM ? "FH" : "AD"}</span><div><b style="font-size:.92rem">${CRM ? esc(clinic.name) : "ADPHC Family Health"}</b><div style="font-size:.72rem;opacity:.8">Verified business account</div></div></div>
        <div class="ph-body"><div class="bubble lang-${lang}" dir="${rtl ? "rtl" : "ltr"}" lang="${lang}">${esc(CRM ? CRM_NOTICE[lang] : (NOTICE[lang] || NOTICE.en))}\n<span class="chatlink">${CRM ? "portal.clinic.example/p/test" : "scope.adphc.ae/f/test"}</span><span class="ts">09:30</span></div>
          ${reply == null ? `<div class="qr lang-${lang}" dir="${rtl ? "rtl" : "ltr"}">${t.opts.map((o, i) => `<button data-tr-r="${i}" type="button">${esc(o)}</button>`).join("")}</div>`
            : `<div class="reply" dir="${rtl ? "rtl" : "ltr"}">${esc(t.opts[reply])}</div><div class="bubble" style="font-size:.85rem">${["Booked. One visit for everyone. A reminder comes the day before.",
              "Another time was offered; the family picked the next free slot.", "Your family doctor's team will call within 2 working days.", "Done. You will get no more invitations. You can turn them back on in the app."][reply]}<span class="ts">09:31</span></div>`}
        </div></div>
    </div></div>`;
}

/* ---------- visit ---------- */
const OUT_CLOSE = new Set(["Completed", "No concern", "Concern, monitor", "Referred", "Diagnosis confirmed", "Done, result recorded", "Reviewed, care plan set", "Referred to nephrology"]);
function trVisit(ev) {
  const booked = TRY.reply === 0 || TRY.reply === 1;
  if (TRY.signed) return trAfter();
  if (!booked) return `<div class="panel tr-locked"><h3>5 · The visit: the clinician records, the gaps close</h3><p class="small muted">Opens once the family confirms a time in step 4.</p></div>`;
  const clinic = trClinic(TRY.hh), staff = clinic.staff.map(staffOf).filter(Boolean);
  const rows = ev.members.filter(r => r.gaps.length).map(r => {
    return `<div class="member"><div class="mhead"><span class="nm">${esc(r.p.first)}</span><span class="small muted">${ageTxt(r.p.age)}</span></div>
      ${r.gaps.map(g => { const key = r.idx + "|" + g.rule + "|" + (g.visit ?? g.vax?.join(",") ?? (g.hbEval ? "hb" : "")); const list = g.rule === "VAX" ? OUTCOMES.IMM.map(x => x === "Partly completed" ? null : x).filter(Boolean) : CRM && CRM_W[g.rule] ? CRM_OUTCOMES[g.rule] || CRM_OUTCOMES._ : OUTCOMES._;
        const extra = g.rule === "WCV-MCHAT-18" || g.rule === "WCV-MCHAT-24" ? `<input type="number" class="tr-meas" data-key="${r.idx}|mchat|${g.rule}" min="0" max="20" placeholder="Score 0–20" aria-label="M-CHAT-R score" value="${TRY.measures[r.idx + "|mchat|" + g.rule] ?? ""}">`
          : ["CKD-TEST", "CKD-RISK", "CKD-CONFIRM"].includes(g.rule) ? `<input type="number" class="tr-meas" data-key="${r.idx}|egfr" min="3" max="150" placeholder="eGFR" aria-label="eGFR result" value="${TRY.measures[r.idx + "|egfr"] ?? ""}"><input type="number" class="tr-meas" data-key="${r.idx}|uacr" min="0" max="5000" placeholder="UACR mg/g" aria-label="UACR result" value="${TRY.measures[r.idx + "|uacr"] ?? ""}">`
          : g.rule === "BP-CHECK" ? `<input type="number" class="tr-meas" data-key="${r.idx}|sbp" min="70" max="260" placeholder="Systolic mmHg" aria-label="Systolic blood pressure" value="${TRY.measures[r.idx + "|sbp"] ?? ""}">`
          : g.rule === "IF-CORE" || g.rule === "DPP" || g.rule === "DM-SCREEN" ? `<input type="number" class="tr-meas" data-key="${r.idx}|hba1c" step="0.1" min="3" max="20" placeholder="HbA1c %" aria-label="HbA1c result" value="${TRY.measures[r.idx + "|hba1c"] ?? ""}">`
          : g.rule === "WCV-CBC-12" && !g.hbEval ? `<input type="number" class="tr-meas" data-key="${r.idx}|hb" step="0.1" min="3" max="20" placeholder="Hb g/dL" aria-label="Haemoglobin result" value="${TRY.measures[r.idx + "|hb"] ?? ""}">` : "";
        return `<div class="tr-vrow"><span class="small">${chip(g.status)} ${esc(g.item)}</span><span class="tr-vin"><select class="tr-out" data-key="${esc(key)}" aria-label="Outcome for ${esc(g.item)}"><option value="">Not recorded</option>${list.map(o => opt(o, TRY.outcomes[key] || "", o)).join("")}</select>${extra}</span></div>`; }).join("")}</div>`;
  }).join("");
  const nRec = Object.values(TRY.outcomes).filter(Boolean).length;
  return `<div class="panel" style="display:grid;gap:12px">
    <h3 style="margin:0">5 · The visit: the clinician records, the gaps close</h3>
    <p class="small">Record what happened for each item. Gaps are not ticked off by hand: the record changes (a date, a vaccine, a score), the same rules run again, and an item closes only if the record now satisfies the guideline. A new result can open a new item.</p>
    ${rows}
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:end">
      <label class="cvf" style="min-width:240px">Signing clinician<select id="tr-clin">${staff.map(c => opt(c.id, TRY.clin || staff[0].id, `${c.name}, ${c.role}`)).join("")}</select></label>
      <label class="cvcheck small" style="max-width:420px"><input type="checkbox" id="tr-attest" ${TRY.attest ? "checked" : ""}><span>I reviewed S.C.O.P.E's suggestions. The findings and decisions recorded here are mine.</span></label>
      <button class="btn" id="tr-sign" type="button" ${TRY.attest && nRec ? "" : "disabled"}>Sign the encounter (${nRec} item${nRec === 1 ? "" : "s"})</button></div></div>`;
}
function trApplyVisit(ev) {
  const slot = trSlot(TRY.hh, TRY.members, TRY.slotShift), date = slot.date, before = {ev, members: JSON.parse(JSON.stringify(TRY.members))};
  const fhirEntries = [], recorded = [];
  ev.members.forEach(r => {
    const p = TRY.members[r.idx], meas = k => TRY.measures[r.idx + "|" + k];
    r.gaps.forEach(g => {
      const key = r.idx + "|" + g.rule + "|" + (g.visit ?? g.vax?.join(",") ?? (g.hbEval ? "hb" : "")), out = TRY.outcomes[key];
      if (!out) return;
      recorded.push({who: p.first, item: g.item, out});
      const ref = `Patient/test-${r.idx + 1}`;
      if (out === "Declined") { p.declined = [...new Set([...(p.declined || []), g.rule])]; fhirEntries.push({resourceType: "Procedure", status: "not-done", statusReason: {text: "Declined by patient or parent"}, subject: {reference: ref}, code: {text: g.item}}); return; }
      if (!OUT_CLOSE.has(out)) return;
      if (g.rule === "VAX") { p.vax_missing = (p.vax_missing || []).filter(v => !(g.vax || []).includes(v)); fhirEntries.push({resourceType: "Immunization", status: "completed", patient: {reference: ref}, occurrenceDateTime: date, vaccineCode: {text: g.item}}); return; }
      if (g.rule === "WCV-VISIT") p.wcv_attended = [...new Set([...(p.wcv_attended || []), g.visit])].sort((a, b) => a - b);
      else if (g.rule === "SCH-ANNUAL") p.last_school_exam = date;
      else if (g.rule === "WCV-MCHAT-18" || g.rule === "WCV-MCHAT-24") { const s = meas("mchat|" + g.rule); p[g.rule === "WCV-MCHAT-18" ? "mchat18" : "mchat24"] = s == null || s === "" ? 0 : +s;
        fhirEntries.push({resourceType: "Observation", status: "final", subject: {reference: ref}, code: {text: "M-CHAT-R total score"}, valueInteger: p[g.rule === "WCV-MCHAT-18" ? "mchat18" : "mchat24"]}); }
      else if (g.rule === "WCV-MCHAT-REF") p.mchat_referral_done = true;
      else if (g.rule === "WCV-CBC-12") { if (g.hbEval) p.anaemia_evaluated = true; else { p.cbc_done = true; const hb = meas("hb"); if (hb != null && hb !== "") { p.hb = +hb;
        fhirEntries.push({resourceType: "Observation", status: "final", subject: {reference: ref}, code: {coding: [{system: "http://loinc.org", code: "718-7", display: "Hemoglobin [Mass/volume] in Blood"}]}, valueQuantity: {value: +hb, unit: "g/dL"}}); } } }
      else if (["WCV-HEAR", "WCV-VISION3", "WCV-BP", "WCV-ORAL"].includes(g.rule)) { const m = p.age * 12, pool = g.rule === "WCV-HEAR" ? [48, 60, 72] : g.rule === "WCV-ORAL" ? RK.wcv_ages.filter(v => v >= 12) : [36, 48, 60, 72];
        const v = [...pool].reverse().find(x => x <= m); if (v) p.wcv_attended = [...new Set([...(p.wcv_attended || []), v])].sort((a, b) => a - b); }
      else if (["CKD-TEST", "CKD-RISK", "CKD-CONFIRM"].includes(g.rule)) {
        const e = meas("egfr"), u = meas("uacr"), was = kdigo(p.egfr, p.uacr);
        if (e != null && e !== "") p.egfr = +e; if (u != null && u !== "") p.uacr = +u;
        p.last_kidney_test = date; if (g.rule === "CKD-RISK") p.ckd_risk_done = true;
        const now = kdigo(p.egfr, p.uacr);
        if (g.rule === "CKD-CONFIRM" && now && now.abnormal) p.ckd_confirmed = true;
        if (e != null && e !== "") fhirEntries.push({resourceType: "Observation", status: "final", subject: {reference: ref}, code: {coding: [{system: "http://loinc.org", code: "98979-8", display: "eGFR (CKD-EPI 2021)"}]}, valueQuantity: {value: +e, unit: "mL/min/1.73m2"}});
        if (u != null && u !== "") fhirEntries.push({resourceType: "Observation", status: "final", subject: {reference: ref}, code: {coding: [{system: "http://loinc.org", code: "9318-7", display: "Albumin/Creatinine [Mass Ratio] in Urine"}]}, valueQuantity: {value: +u, unit: "mg/g"}});
        if (g.rule === "CKD-CONFIRM" && p.ckd_confirmed) fhirEntries.push({resourceType: "Condition", clinicalStatus: {text: "active"}, subject: {reference: ref}, code: {text: `Chronic kidney disease, KDIGO ${now.G || ""}${now.A || ""}`}});
      }
      else if (g.rule === "CKD-CARE") p.ckd_care_reviewed = true;
      else if (g.rule === "DM-SCREEN") { const a1c = meas("hba1c"); p.dm_screen_done = true; if (a1c != null && a1c !== "") p.hba1c = +a1c; if (a1c != null && a1c !== "") fhirEntries.push({resourceType: "Observation", status: "final", subject: {reference: ref}, code: {coding: [{system: "http://loinc.org", code: "4548-4", display: "Hemoglobin A1c/Hemoglobin.total in Blood"}]}, valueQuantity: {value: +a1c, unit: "%"}}); }
      else if (g.rule === "BP-CHECK") { const sb = meas("sbp"); if (sb != null && sb !== "") { p.sbp = +sb; fhirEntries.push({resourceType: "Observation", status: "final", subject: {reference: ref}, code: {coding: [{system: "http://loinc.org", code: "8480-6", display: "Systolic blood pressure"}]}, valueQuantity: {value: +sb, unit: "mm[Hg]"}}); } }
      else if (ADULT_KEY[g.rule]) { p[ADULT_KEY[g.rule]] = date; if (g.rule === "IF-CORE") { const a1c = meas("hba1c"); if (a1c != null && a1c !== "") p.hba1c = +a1c; } }
      else if (g.rule === "PATHWAY-GAP") p.last_employer_check = date;
      else if (g.rule === "DPP") { p.dpp_referred = true; const a1c = meas("hba1c"); if (a1c != null && a1c !== "") p.hba1c = +a1c; }
      else if (g.rule === "DEV-PRIORITY") p.dev_review_done = true;
      if (g.rule !== "WCV-MCHAT-18" && g.rule !== "WCV-MCHAT-24" && !(g.rule === "WCV-CBC-12" && !g.hbEval))
        fhirEntries.push({resourceType: out === "Referred" ? "ServiceRequest" : "Procedure", status: out === "Referred" ? "active" : "completed", intent: out === "Referred" ? "order" : undefined, subject: {reference: ref}, code: {text: g.item}, note: [{text: out}]});
      if ((g.rule === "IF-CORE" || g.rule === "DPP") && meas("hba1c") != null && meas("hba1c") !== "")
        fhirEntries.push({resourceType: "Observation", status: "final", subject: {reference: ref}, code: {coding: [{system: "http://loinc.org", code: "4548-4", display: "Hemoglobin A1c/Hemoglobin.total in Blood"}]}, valueQuantity: {value: +meas("hba1c"), unit: "%"}});
    });
  });
  const clin = staffOf(TRY.clin) || staffOf(trClinic(TRY.hh).staff[0]);
  const bundle = {resourceType: "Bundle", type: "transaction", entry: [{resourceType: "Encounter", status: "finished", class: {system: "http://terminology.hl7.org/CodeSystem/v3-ActCode", code: "AMB"},
    type: [{text: "Family Health Day"}], period: {start: date}, participant: [{individual: {display: clin.name}}], serviceProvider: {display: trClinic(TRY.hh).name}}, ...fhirEntries].map(resource => ({resource: JSON.parse(JSON.stringify(resource))}))};
  TRY.signed = {before, recorded, bundle, clin: clin.name, date};
  trLog(clin.name, `Signed the encounter: ${recorded.length} item${recorded.length === 1 ? "" : "s"} recorded`, "Treatment");
}
function trAfter() {
  const S = TRY.signed, b = S.before.ev, a = sbEval(TRY.hh, TRY.members.map((p, i) => ({...p, _i: i})));
  a.members.forEach((r, i) => r.idx = i);
  const key = g => g.rule + "|" + g.item;
  const rows = a.members.map((r, i) => {
    const was = b.members[i] ? b.members[i].gaps : [], nowK = new Set(r.gaps.map(key)), wasK = new Set(was.map(key));
    const closed = was.filter(g => !nowK.has(key(g))), opened = r.gaps.filter(g => !wasK.has(key(g))), still = r.gaps.filter(g => wasK.has(key(g)));
    if (!was.length && !r.gaps.length) return "";
    return `<div class="member"><div class="mhead"><span class="nm">${esc(r.p.first)}</span><span class="small muted num">${was.length} open before → ${r.gaps.length} open now</span></div>
      <ul class="gaps">${closed.map(g => `<li><span class="chip c-ok">Closed</span><span>${esc(g.item)}</span></li>`).join("")}
      ${opened.map(g => `<li>${chip(g.status)}<span><b>New from this visit's results:</b> ${esc(g.item)}</span><span class="src">${esc(g.source)}${g.followup ? " · Next step: " + esc(g.followup) : ""}</span></li>`).join("")}
      ${still.map(g => `<li><span class="chip c-sys">Still open</span><span>${esc(g.item)}</span></li>`).join("")}</ul></div>`;
  }).join("");
  const rk0 = CRM ? {rank: 0} : synRank(b.priority), rk1 = CRM ? {rank: 0} : synRank(a.priority), open0 = b.members.reduce((s, r) => s + r.gaps.length, 0), open1 = a.members.reduce((s, r) => s + r.gaps.length, 0);
  return `<div class="panel" style="display:grid;gap:12px">
    <h3 style="margin:0">5 · Visit signed: what changed</h3>
    <div class="alert resolved"><b>Signed</b><span>${esc(S.clin)} · ${esc(dateTxt(S.date))} · ${S.recorded.length} item${S.recorded.length === 1 ? "" : "s"} recorded. The household's record was updated and the rules ran again.</span></div>
    <div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      <div class="kpi"><span class="v num">${open0} → ${open1}</span><span class="l">open care gaps</span></div>
      <div class="kpi"><span class="v num">${b.priority.toFixed(1)} → ${a.priority.toFixed(1)}</span><span class="l">priority score</span></div>
      ${CRM ? (() => { const st = a.members.map(r => r.p.age >= 18 ? kdigo(r.p.egfr, r.p.uacr) : null).find(x => x && x.G); return `<div class="kpi"><span class="v num">${st ? (st.G || "") + (st.A || "") : "–"}</span><span class="l">${st ? "KDIGO category now on record" + (st.label ? ", " + st.label + " risk" : "") : "no kidney result recorded"}</span></div>`; })()
        : `<div class="kpi"><span class="v num">${open1 ? "#" + fmt(rk1.rank) : "Off the list"}</span><span class="l">${open1 ? `worklist rank, was #${fmt(rk0.rank)}` : `was #${fmt(rk0.rank)}; nothing left to invite them for`}</span></div>`}</div>
    ${rows}
    <details class="panel" style="box-shadow:none"><summary>FHIR R4 transaction sent to ${CRM ? "the health record" : "Malaffi"} (preview, pseudonymous)</summary><pre class="mono tr-pre">${esc(JSON.stringify(S.bundle, null, 1))}</pre></details>
    <div><button class="btn ghost" id="tr-again" type="button">Plan the next visit for this household</button></div></div>`;
}

/* ---------- page ---------- */
function trUpdate(force) {
  // re-render only when something changed: a field losing focus must not replace the button being clicked
  const sig = JSON.stringify([TRY.hh, TRY.members, TRY.decision, TRY.holdReason, TRY.reply, TRY.slotShift, !!TRY.signed, TRY.lang, TRY.outcomes, TRY.attest, TRY.log.length, MODEL_GATE.ok]);
  if (!force && sig === TRY._sig) return;
  TRY._sig = sig;
  const ev = sbEval(TRY.hh, TRY.members);
  ev.members.forEach((r, i) => { r.idx = i; });
  $("#tr-find").innerHTML = trFindings(ev);
  $("#tr-inv").innerHTML = trInvitation(ev);
  $("#tr-visit").innerHTML = trVisit(ev);
  $("#tr-log").innerHTML = `<h3>Audit trail of this session</h3>${TRY.log.length ? `<div class="tbl-wrap"><table><thead><tr><th>Time</th><th>Who</th><th>What</th><th>Purpose of use</th></tr></thead><tbody>${TRY.log.map(l => `<tr><td class="num">${l.t}</td><td>${esc(l.who)}</td><td>${esc(l.what)}</td><td>${esc(l.purpose)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <p class="tiny muted">Kept in this page's memory only and cleared on reload. In production every read and write is a FHIR AuditEvent with role and purpose of use.</p>`;
  TRY._ev = ev;
}
function renderTry() {
  if (!TRY.hh) trLoad(CRM ? "htn" : "family");
  SYN_RANK = null;
  $("#v-try").innerHTML = `
    <div style="display:grid;gap:8px">${CRM ? `<span class="eyebrow">Try it · your own test patient</span><h2>Enter a primary-care record, see the silent kidney and diabetes risk, then close the gaps</h2>
      <p class="lede">Start from an example or type your own: age, blood pressure, BMI, diagnoses, last eGFR and UACR. S.C.O.P.E applies KDIGO 2024 and ADA rules and two calibrated models (silent kidney disease, cardiometabolic risk), in your browser.` : `<span class="eyebrow">Try it · your own test household</span><h2>Enter a household, see who needs what and why, then close the gaps</h2>
      <p class="lede">Start from an example or type your own: ages, visits, vaccines, results, insurance, language. S.C.O.P.E runs the same guideline rules and calibrated models as the console, in your browser.`} A person approves the invitation, the family answers in its own language, and the clinician's record closes the gaps. Nothing you enter is sent or stored; reloading the page clears it.</p></div>
    <div class="tr-grid"><div id="tr-editor" class="tr-col"></div><div class="tr-col"><div id="tr-find" style="display:grid;gap:22px"></div></div></div>
    <div id="tr-inv"></div><div id="tr-visit"></div><div class="panel" id="tr-log"></div>`;
  trEditor(); trUpdate(true);
  const root = $("#v-try");
  if (root.dataset.wired) return;
  root.dataset.wired = "1";
  let timer = null;
  root.addEventListener("input", e => {
    const t = e.target;
    if (t.id === "tr-json") return;
    if (t.classList.contains("tr-meas")) { TRY.measures[t.dataset.key] = t.value; return; }
    if (!t.dataset.t || t.closest("#tr-editor") == null) return;
    if (t.tagName === "SELECT" || t.type === "checkbox") return;    // handled on change
    trSet(t); clearTimeout(timer); timer = setTimeout(() => { if (TRY.decision || TRY.reply != null || TRY.signed) trReset("Data changed: decision and invitation reset"); trUpdate(); }, 250);
  });
  root.addEventListener("change", e => {
    const t = e.target;
    if (t.id === "tr-example") { t.value === "blank" ? (Object.assign(TRY, {hh: JSON.parse(JSON.stringify(HH_DEFAULT)), members: [newMember("adult")], example: "blank"}), trReset("Started an empty household")) : trLoad(t.value); trEditor(); trUpdate(); return; }
    if (t.id === "tr-lang") { TRY.lang = t.value; trLog("Outreach worker", `Previewed the invitation in ${Object.keys(LANGS).find(k => LANGS[k] === t.value)}`, "Outreach"); trUpdate(); return; }
    if (t.id === "tr-clin") { TRY.clin = t.value; return; }
    if (t.id === "tr-attest") { TRY.attest = t.checked; trUpdate(); return; }
    if (t.classList.contains("tr-out")) { TRY.outcomes[t.dataset.key] = t.value; trUpdate(); return; }
    if (t.classList.contains("tr-meas")) { TRY.measures[t.dataset.key] = t.value; return; }
    if (t.id === "tr-file") { const f = t.files[0]; if (!f) return; if (f.size > 200000) { TRY.err = "That file is too large for a test household."; trEditor(); return; }
      f.text().then(txt => trApplyJSON(txt)).catch(() => { TRY.err = "Could not read that file."; trEditor(); }); return; }
    if (!t.dataset.t || t.closest("#tr-editor") == null) return;
    trSet(t);
    if (TRY.decision || TRY.reply != null || TRY.signed) trReset("Data changed: decision and invitation reset");
    if (t.dataset.struct || t.dataset.t.startsWith("age") || ["mchat18", "mchat24", "hb"].includes(t.dataset.k) || t.dataset.m === "hh" && t.dataset.k === "insurance") trEditor();
    trUpdate();
  });
  root.addEventListener("click", e => {
    const t = e.target.closest("button"); if (!t) return;
    const reason = () => ($("#tr-reason") || {}).value || "";
    if (t.id === "tr-add-adult" || t.id === "tr-add-child") { TRY.members.push(newMember(t.id === "tr-add-child" ? "child" : "adult")); trReset("Added a member"); trEditor(); trUpdate(); }
    else if (t.classList.contains("tr-del")) { TRY.members.splice(+t.dataset.i, 1); trReset("Removed a member"); trEditor(); trUpdate(); }
    else if (t.id === "tr-import-btn") { TRY.importOpen = !TRY.importOpen; TRY.err = ""; trEditor(); }
    else if (t.id === "tr-json-apply") trApplyJSON($("#tr-json").value);
    else if (t.id === "tr-copy") { const txt = $("#tr-json").value; Promise.resolve().then(() => navigator.clipboard.writeText(txt)).then(() => { $("#tr-json-msg").textContent = "Copied."; },
      () => { $("#tr-json").select(); $("#tr-json-msg").textContent = "Selected: press Ctrl+C or Cmd+C to copy."; }); }
    else if (t.id === "tr-approve") { TRY.decision = "approve"; trLog("Outreach worker", "Approved one Family Health Day invitation", "Outreach"); trUpdate(); }
    else if (t.id === "tr-hold") { TRY.decision = "hold"; TRY.holdReason = reason(); trLog("Outreach worker", "Held for nurse review: " + TRY.holdReason, "Outreach"); trUpdate(); }
    else if (t.id === "tr-none") { TRY.decision = "none"; TRY.holdReason = reason(); trLog("Outreach worker", "Decided not to contact: " + TRY.holdReason, "Outreach"); trUpdate(); }
    else if (t.id === "tr-undo") { trReset(); trLog("Outreach worker", "Reopened the decision", "Outreach"); trUpdate(); }
    else if (t.dataset.trR != null) {
      const i = +t.dataset.trR; TRY.reply = i;
      if (i === 1) TRY.slotShift = 2;
      if (i === 3) { TRY.hh.consent.outreach = false; trLog("Family", "Turned invitations off from the WhatsApp notice", "Consent"); trEditor(); }
      else trLog("Family", ["Confirmed the Family Health Day", "Asked for another time and booked it", "Asked to talk to their doctor first"][i], "Outreach");
      trUpdate();
    }
    else if (t.id === "tr-sign") { trApplyVisit(TRY._ev); trEditor(); trUpdate(); $("#tr-visit").scrollIntoView({block: "start"}); }
    else if (t.id === "tr-again") { Object.assign(TRY, {decision: null, reply: null, slotShift: 0, signed: null, outcomes: {}, measures: {}, attest: false}); trLog("Outreach worker", "Started the next cycle for this household", "Outreach"); trUpdate(); $("#tr-find").scrollIntoView({block: "start"}); }
  });
}
function trApplyJSON(txt) {
  try { const {hh, members} = cleanImport(JSON.parse(txt)); Object.assign(TRY, {hh, members, example: "blank", err: `Imported ${members.length} member${members.length > 1 ? "s" : ""}.`}); trReset("Imported a household from JSON"); }
  catch (e) { TRY.err = "Not imported: " + (e.message || "invalid JSON"); }
  trEditor(); trUpdate();
}

/* ================= EVIDENCE: the frozen model on real people (NHANES), and fairness by group ================= */
const NH = /*__NHANES__*/null;
function aucChart(rows, lo = .6, hi = .9) {
  // rows: [{label, sub, scores: [[name, auc, ci|null, colorVar]]}]
  const W = 640, rowH = 24, pad = {l: 150, r: 64, t: 22, b: 30}, n = rows.reduce((s, r) => s + r.scores.length + .6, 0), H = pad.t + pad.b + n * rowH + rows.length * 18;
  const X = v => pad.l + (v - lo) / (hi - lo) * (W - pad.l - pad.r);
  let y = pad.t, g = "";
  for (let v = lo; v <= hi + 1e-9; v += .05) g += `<line x1="${X(v)}" x2="${X(v)}" y1="${pad.t - 6}" y2="${H - pad.b}" stroke="var(--line)"/><text x="${X(v)}" y="${H - pad.b + 16}" text-anchor="middle" font-size="11" fill="var(--muted)">${v.toFixed(2)}</text>`;
  for (const r of rows) {
    g += `<text x="0" y="${y + 10}" font-size="12" font-weight="600" fill="var(--ink)">${esc(r.label)}${r.sub ? `<tspan font-size="10.5" font-weight="400" fill="var(--muted)">  ·  ${esc(r.sub)}</tspan>` : ""}</text>`;
    y += 18;
    for (const [name, auc, ci, col] of r.scores) {
      const cy = y + rowH / 2;
      g += `<text x="${pad.l - 10}" y="${cy + 4}" text-anchor="end" font-size="11" fill="var(--ink-2)">${esc(name)}</text>`;
      if (ci) g += `<line x1="${X(ci[0])}" x2="${X(ci[1])}" y1="${cy}" y2="${cy}" stroke="${col}" stroke-width="2.5" stroke-linecap="round" opacity=".55"/>`;
      g += `<circle cx="${X(auc)}" cy="${cy}" r="5.5" fill="${col}" stroke="var(--surface)" stroke-width="2"><title>${esc(r.label)} · ${esc(name)}: AUC ${auc.toFixed(3)}${ci ? ` (95% CI ${ci[0].toFixed(3)}–${ci[1].toFixed(3)})` : ""}</title></circle>
        <text x="${W - pad.r + 8}" y="${cy + 4}" font-size="11" fill="var(--ink)" class="num">${auc.toFixed(2)}</text>`;
      y += rowH;
    }
    y += rowH * .6;
  }
  g += `<text x="${(pad.l + W - pad.r) / 2}" y="${H - 2}" text-anchor="middle" font-size="11" fill="var(--ink-2)">Area under the ROC curve (0.5 = chance)</text>`;
  return `<div class="tr-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="AUC comparison">${g}</svg></div>`;
}
const COL = {"S.C.O.P.E model (frozen)": "var(--teal)", FINDRISC: "var(--amber)", "Age only": "var(--base)"};
const SHORT = {"S.C.O.P.E model (frozen)": "S.C.O.P.E", FINDRISC: "FINDRISC", "Age only": "Age only"};
function renderEvidence() {
  renderEvidenceBase();
  if (CRM) $("#v-evidence").insertAdjacentHTML("afterbegin", ckdEvidenceHTML());
}
function renderEvidenceBase() {
  const el = $("#v-evidence");
  if (!NH) { el.innerHTML = `<p class="muted">Validation results are not bundled in this build.</p>`; return; }
  const U = NH.undiagnosed_diabetes, Y = NH.dysglycaemia, F = NH.flow, K = Object.keys(COL), d = U.difference_scope_minus_findrisc;
  const ci = c => `${c[0].toFixed(2)}–${c[1].toFixed(2)}`;
  const outcomeRows = [["Undiagnosed diabetes", `HbA1c ≥ 6.5% or fasting glucose ≥ 126 mg/dL · ${fmt(U.cases)} cases`, U], ["Dysglycaemia", `HbA1c ≥ 5.7% · ${fmt(Y.cases)} cases`, Y]]
    .map(([label, sub, o]) => ({label, sub, scores: K.map(k => [SHORT[k], o[k].auc, o[k].auc_ci, COL[k]])}));
  const G = NH.auc_by_group_undiagnosed_diabetes;
  const groupRows = Object.entries(G).map(([g, v]) => ({label: g, sub: `n = ${fmt(v.n)} · ${v.cases} cases`, scores: K.map(k => [SHORT[k], v[k], null, COL[k]])}));
  const dec = U.prevalence_by_scope_decile, dmx = Math.max(...dec);
  const decBars = `<div class="tr-dec" role="img" aria-label="Observed prevalence of undiagnosed diabetes by S.C.O.P.E score decile">${dec.map((v, i) => `<div class="tr-decc"><span class="num tiny">${pct(v, 1)}</span><i style="height:${Math.max(2, v / dmx * 140)}px" title="Decile ${i + 1}: ${pct(v, 1)}"></i><span class="tiny muted">${i + 1}</span></div>`).join("")}</div>`;
  const au = (D.audit["Nationality group"] || []).filter(r => !r.suppressed && r.base_sens != null && r.bayt_sens != null);
  const dumb = au.map(r => `<div class="tr-dumb"><span class="small">${esc(r.segment)}</span><span class="tr-dtrack"><i class="a" style="left:${r.base_sens * 100}%" title="Age and sex rules ${pct(r.base_sens)}"></i><i class="b" style="left:${r.bayt_sens * 100}%" title="S.C.O.P.E with equity floor ${pct(r.bayt_sens)}"></i>
    <span class="tr-dline" style="left:${Math.min(r.base_sens, r.bayt_sens) * 100}%;width:${Math.abs(r.bayt_sens - r.base_sens) * 100}%"></span></span><span class="num small">${pct(r.base_sens)} → <b>${pct(r.bayt_sens)}</b></span></div>`).join("");
  const asian = G["Non-Hispanic Asian"];
  el.innerHTML = `
  <div style="display:grid;gap:8px"><span class="eyebrow">Evidence on real people</span><h2>Tested, unchanged, on ${fmt(F.analysed)} real adults it had never seen</h2>
    <p class="lede">The adult model was trained only on the synthetic Abu Dhabi population, then frozen and applied to the US National Health and Nutrition Examination Survey 2017–March 2020 (CDC/NCHS public files). No refitting, no recalibration. Measured HbA1c defines the outcome and is never an input; the model sees only what a primary-care record holds. FINDRISC, the published Finnish Diabetes Risk Score, is the benchmark.</p></div>
  <div class="kpis">
    <div class="kpi"><span class="v num">${U["S.C.O.P.E model (frozen)"].auc.toFixed(2)}</span><span class="l">S.C.O.P.E AUC for undiagnosed diabetes (95% CI ${ci(U["S.C.O.P.E model (frozen)"].auc_ci)})</span></div>
    <div class="kpi"><span class="v num">${U.FINDRISC.auc.toFixed(2)}</span><span class="l">FINDRISC AUC on the same people (95% CI ${ci(U.FINDRISC.auc_ci)})</span></div>
    <div class="kpi"><span class="v num">+${d.auc.toFixed(3)}</span><span class="l">paired difference (95% CI ${d.ci[0].toFixed(3)} to ${d.ci[1].toFixed(3)}): better, and the interval excludes zero</span></div>
    <div class="kpi"><span class="v num">${pct(U["S.C.O.P.E model (frozen)"].top10)}</span><span class="l">of undiagnosed cases found in the top 10% of scores (FINDRISC ${pct(U.FINDRISC.top10)}, age alone ${pct(U["Age only"].top10)})</span></div></div>
  <div class="grid2">
    <div class="panel"><h3>Discrimination, with 95% intervals</h3><p class="small muted" style="margin-bottom:8px">Survey-weighted; intervals from 400 bootstrap replicates that resample primary sampling units within strata.</p>
      ${aucChart(outcomeRows, .65, .85)}
      <div class="legend">${K.map(k => `<span><i style="background:${COL[k]}"></i>${SHORT[k]}</span>`).join("")}</div></div>
    <div class="panel" style="display:grid;gap:10px;align-content:start"><h3>Does the ranking find the right people?</h3>
      <p class="small muted">Share of people with undiagnosed diabetes in each tenth of the population, from the lowest S.C.O.P.E score (1) to the highest (10).</p>
      ${decBars}
      <p class="small">The top tenth holds ${pct(dec[9], 1)} prevalence against ${pct(dec[0], 1)} in the bottom tenth: outreach aimed at the top deciles reaches far more undiagnosed people per invitation.</p>
      <dl class="kv"><dt>Participants</dt><dd class="num">${fmt(F.participants)}</dd><dt>Aged 20–79</dt><dd class="num">${fmt(F.aged_20_79)}</dd><dt>No diagnosed diabetes</dt><dd class="num">${fmt(F.without_diagnosed_diabetes)}</dd><dt>Analysed (HbA1c and BMI measured)</dt><dd class="num"><b>${fmt(F.analysed)}</b></dd></dl></div></div>
  <div class="grid2">
    <div class="panel"><h3>Fairness: does it work equally well for each group?</h3><p class="small muted" style="margin-bottom:8px">AUC for undiagnosed diabetes within each NHANES race and ethnicity group (groups with at least 15 cases).</p>
      ${aucChart(groupRows, .65, .85)}
      <div class="alert open" style="margin-top:8px"><b>Gap found</b><span>In Non-Hispanic Asian adults the model (AUC ${asian["S.C.O.P.E model (frozen)"].toFixed(3)}) barely beats age alone (${asian["Age only"].toFixed(3)}). NHANES Asian is a mixed group, not South Asian, but this is the group S.C.O.P.E most needs to serve in Abu Dhabi. The pilot therefore recalibrates on local South Asian data first, and the model gate blocks any segment that falls below the published score.</span></div></div>
    <div class="panel" style="display:grid;gap:10px;align-content:start"><h3>Fairness in Abu Dhabi: who gets invited</h3>
      <p class="small muted">Synthetic population, same 600-person outreach budget. Share of people with real unmet need who are invited, by nationality group: age and sex rules today (grey) against S.C.O.P.E with its language-by-nationality equity floor (blue).</p>
      ${dumb}
      <p class="small">Groups with the most unmet need gain the most. Where a group's share falls (Western/other here), the fixed budget has moved to people with more need; the audit flags any group that falls behind, every cycle.</p>
      <p class="tiny muted">Simulated, not observed. Full audit with suppression of small cells: <a href="#safeguards">Safeguards</a>.</p></div></div>
  <div class="panel" style="display:grid;gap:8px"><h3>What this does and does not show</h3><ul class="rules">
    <li>It shows that what the model learnt transfers to real people: it ranks real adults by their chance of undiagnosed diabetes better than a validated published score.</li>
    <li>Without the "no blood test in 3 years" input, which FINDRISC does not use, the AUC is still ${NH.sensitivity_undiagnosed_diabetes["S.C.O.P.E without the testing-history input"].toFixed(2)}: the gain does not come from that one item.</li>
    <li>It does not show performance in Abu Dhabi, for children, or for 3-year cardiometabolic events. That is what the pilot measures, with recalibration on Malaffi data before any live use.</li>
    ${NH.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>
    <p class="tiny muted">Code: <a href="https://github.com/ManOfGenius/scope-future-health/blob/main/validation/nhanes_validate.py" target="_blank" rel="noopener">validation/nhanes_validate.py</a>. Data: ${esc(NH.data)}.</p></div>`;
}
