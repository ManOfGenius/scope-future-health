/* ================= Cardio-renal-metabolic (CRM) edition =================
   Same engine, a different care pathway: silent chronic kidney disease, undiagnosed diabetes and blood pressure,
   for primary care anywhere. Rules from KDIGO 2024 and the ADA Standards of Care; the kidney risk model was developed
   and validated on NHANES 2017-2020 (validation/ckd_nhanes.py). Built with EDITION=crm. */
const EDITION = /*__EDITION__*/"adphc";
const CRM = EDITION === "crm";
const MK = /*__CKD_MODEL__*/null;
const CKD_CUT = /*__CKD_CUT__*/0.2;          // kidney-model risk above which people outside the guideline's risk groups are offered a test
const CRM_W = {"CKD-CONFIRM": 3, "CKD-CARE": 3, "CKD-TEST": 2, "CKD-RISK": 2, "DM-SCREEN": 1.5, "BP-CHECK": 1, "DPP": 1.5};
const CRM_SRC = {
  test: "KDIGO 2024 CKD guideline: test people at risk (diabetes, hypertension, cardiovascular disease) with eGFR and UACR; ADA Standards of Care: at least yearly in diabetes",
  confirm: "KDIGO 2024: chronic kidney disease means an abnormal eGFR or albuminuria present for more than 3 months",
  care: "KDIGO 2024: staging by GFR (G) and albuminuria (A) categories, risk heat map, monitoring frequency; treatment decided by the clinician",
  dm: "ADA Standards of Care: screen adults from 35, or earlier with overweight and another risk factor, at least every 3 years",
  bp: "ESH 2023 / ACC-AHA 2017: measure blood pressure at least yearly in adults with risk factors",
  risk: "S.C.O.P.E kidney model (NHANES 2017-2020): high risk outside the guideline's risk groups; the clinician confirms"};
function kdigo(egfr, uacr) {
  if (egfr == null && uacr == null) return null;
  const G = egfr == null ? null : egfr >= 90 ? "G1" : egfr >= 60 ? "G2" : egfr >= 45 ? "G3a" : egfr >= 30 ? "G3b" : egfr >= 15 ? "G4" : "G5";
  const A = uacr == null ? null : uacr < 30 ? "A1" : uacr <= 300 ? "A2" : "A3";
  const gi = ["G1", "G2", "G3a", "G3b", "G4", "G5"].indexOf(G), ai = ["A1", "A2", "A3"].indexOf(A);
  const HEAT = [[0, 1, 2], [0, 1, 2], [1, 2, 3], [2, 3, 3], [3, 3, 3], [3, 3, 3]];
  const risk = gi < 0 || ai < 0 ? null : HEAT[gi][ai];
  return {G, A, gi, ai, risk, label: risk == null ? null : ["low", "moderately increased", "high", "very high"][risk],
    monitor: risk == null ? null : ["once a year if CKD", "once a year", "twice a year", "three or more times a year"][risk],
    abnormal: (egfr != null && egfr < 60) || (uacr != null && uacr >= 30)};
}
function crmRiskGroup(p) { return !!(p.t2d_known || p.htn || p.cvd || p.hf); }
function sbCrmGaps(p) {
  const gaps = [], a = p.age;
  if (a < 18) return gaps;
  const ds = dsOf(p.last_kidney_test), st = kdigo(p.egfr, p.uacr);
  if (p.ckd_confirmed) {
    if (!p.ckd_care_reviewed) gaps.push({rule: "CKD-CARE", item: `Kidney care review: KDIGO ${st && st.G || "G?"}${st && st.A || "A?"}${st && st.label ? ", " + st.label + " risk" : ""}. Confirm cause, blood-pressure and treatment plan, monitoring ${st && st.monitor || "as advised"}`,
      status: "overdue", days: 0, source: CRM_SRC.care, followup: "Clinician decides treatment; record the plan in the encounter"});
    else if (ds == null || ds > 365) gaps.push({rule: "CKD-TEST", item: "Kidney monitoring: eGFR and UACR", status: ds == null ? "never" : "overdue", days: ds == null ? 0 : Math.trunc(ds - 365), source: CRM_SRC.care});
  } else if (st && st.abnormal && ds != null && ds <= 730) {
    gaps.push({rule: "CKD-CONFIRM", item: `Repeat eGFR and UACR to confirm (last: ${p.egfr != null ? "eGFR " + p.egfr : ""}${p.egfr != null && p.uacr != null ? ", " : ""}${p.uacr != null ? "UACR " + p.uacr + " mg/g" : ""})`,
      status: ds > 90 ? "overdue" : "due", days: Math.max(0, Math.trunc(ds - 90)), source: CRM_SRC.confirm, followup: "If still abnormal after 3 months: stage and plan care (KDIGO)"});
  } else if (crmRiskGroup(p) && (ds == null || ds > 365)) {
    gaps.push({rule: "CKD-TEST", item: "Kidney check: eGFR (serum creatinine) and urine albumin-to-creatinine ratio (UACR)", status: ds == null ? "never" : "overdue",
      days: ds == null ? 0 : Math.trunc(ds - 365), source: CRM_SRC.test, followup: "Abnormal result: repeat within 3 months to confirm"});
  }
  if (!p.t2d_known && p.hba1c == null && !p.dm_screen_done && (a >= 35 || (p.bmi >= 25 && (p.htn || p.famhx_t2d_reported || p.cvd))))
    gaps.push({rule: "DM-SCREEN", item: "Diabetes screen: HbA1c or fasting glucose", status: "never", days: 0, source: CRM_SRC.dm});
  if (p.sbp == null && a >= 18) gaps.push({rule: "BP-CHECK", item: "Blood pressure measurement", status: "never", days: 0, source: CRM_SRC.bp});
  return gaps;
}
function ckdFeatures(p) {
  const ag = (p.age - 50) / 10;
  return {age_per10: ag, age_sq: ag * ag, female: +(p.sex === "F"), bmi_per5: ((p.bmi ?? 28) - 28) / 5, sbp_per10: ((p.sbp ?? 125) - 125) / 10,
    hypertension: +!!p.htn, bp_medication: +!!p.bp_med, diabetes: +!!p.t2d_known, prediabetes_told: +!!p.prediabetes_told,
    cardiovascular_disease: +!!p.cvd, heart_failure: +!!p.hf, current_smoker: +(p.smoke && p.smoke !== "none")};
}
const CRM_FIX = {"Age (curve)": null};   // the age curve is folded into "Age" when explaining
function ckdScore(p) {
  if (!MK || p.age < 20 || p.ckd_confirmed) return null;
  const pr = sbPredict(MK, ckdFeatures(p));
  const merged = {};
  pr.contrib.forEach(([l, v, k, x]) => { const key = k === "age_sq" ? "age_per10" : k; const lab = k === "age_sq" ? "Age" : l;
    merged[key] = merged[key] ? [lab, merged[key][1] + v, key, merged[key][3]] : [lab, v, key, x]; });
  const contrib = Object.values(merged).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  return {model: "kidney", risk: pr.risk, lo: pr.lo, hi: pr.hi, rr: Math.round(pr.risk / MK.prevalence * 100) / 100, factors: contrib.filter(t => Math.abs(t[1]) > .05).slice(0, 4), all: contrib};
}
const CRM_LANGS = {English: "en", "Türkçe": "tr", "Français": "fr", "العربية": "ar"};
const CRM_LOCALE = {en: "en-GB", tr: "tr-TR", fr: "fr-FR", ar: "ar"};
const CRM_T = {
  en: {adult: "Hello {name}, this is {clinic}. Our records show you are due for a short preventive check (kidneys, blood sugar and blood pressure). We have reserved a time for you: {date} at {time}.",
       parent: "Hello {name}, this is {clinic}. {n} members of your family are due for short preventive checks. We have reserved one visit for all of you: {date} at {time}.",
       opts: ["Confirm", "Another time", "Talk to my doctor first", "Stop messages"]},
  tr: {adult: "Merhaba {name}, {clinic} olarak size ulaşıyoruz. Kayıtlarımıza göre kısa bir koruyucu sağlık kontrolünüzün (böbrek, kan şekeri ve tansiyon) zamanı geldi. Sizin için bir randevu ayırdık: {date}, saat {time}.",
       parent: "Merhaba {name}, {clinic} olarak size ulaşıyoruz. Ailenizden {n} kişinin kısa koruyucu kontrollerinin zamanı geldi. Hepiniz için tek bir randevu ayırdık: {date}, saat {time}.",
       opts: ["Onayla", "Başka bir zaman", "Önce doktorumla konuşayım", "Mesajları durdur"]},
  fr: {adult: "Bonjour {name}, ici {clinic}. D'après votre dossier, un court bilan de prévention (reins, glycémie et tension) est à faire. Nous vous avons réservé un créneau : {date} à {time}.",
       parent: "Bonjour {name}, ici {clinic}. {n} membres de votre famille doivent faire un court bilan de prévention. Nous avons réservé une seule visite pour tous : {date} à {time}.",
       opts: ["Confirmer", "Un autre moment", "Parler d'abord à mon médecin", "Ne plus recevoir de messages"]},
  ar: {adult: "مرحباً {name}، معك {clinic}. تشير سجلاتنا إلى أن موعد فحصك الوقائي القصير (الكلى والسكر وضغط الدم) قد حان. حجزنا لك موعداً: {date} الساعة {time}.",
       parent: "مرحباً {name}، معك {clinic}. حان موعد الفحوص الوقائية القصيرة لـ {n} من أفراد عائلتك. حجزنا زيارة واحدة لكم جميعاً: {date} الساعة {time}.",
       opts: ["تأكيد", "موعد آخر", "أتحدث مع طبيبي أولاً", "إيقاف الرسائل"]}};
const CRM_NOTICE = {en: "New message from your clinic. Open it securely in the patient portal:", tr: "Kliniğinizden yeni bir mesajınız var. Hasta portalında güvenle açın:",
  fr: "Nouveau message de votre centre de santé. Ouvrez-le en toute sécurité dans le portail patient :", ar: "رسالة جديدة من عيادتك. افتحها بأمان في بوابة المرضى:"};
const CRM_PLAIN = {   // en, tr, fr, ar
  "CKD-TEST": ["Kidney check: one blood test and one urine test", "Böbrek kontrolü: bir kan ve bir idrar testi", "Bilan rénal : une prise de sang et une analyse d'urine", "فحص الكلى: تحليل دم وتحليل بول"],
  "CKD-CONFIRM": ["Repeat kidney tests to confirm the result", "Sonucu doğrulamak için böbrek testlerinin tekrarı", "Refaire les tests rénaux pour confirmer le résultat", "إعادة فحوص الكلى لتأكيد النتيجة"],
  "CKD-CARE": ["Kidney care plan with your doctor", "Doktorunuzla böbrek bakım planı", "Plan de soins rénaux avec votre médecin", "خطة رعاية الكلى مع طبيبك"],
  "DM-SCREEN": ["Blood sugar test (HbA1c)", "Kan şekeri testi (HbA1c)", "Dosage du sucre dans le sang (HbA1c)", "تحليل السكر في الدم (HbA1c)"],
  "BP-CHECK": ["Blood pressure check", "Tansiyon ölçümü", "Mesure de la tension artérielle", "قياس ضغط الدم"],
  "DPP": ["Healthy living programme to prevent diabetes", "Diyabeti önlemek için sağlıklı yaşam programı", "Programme de prévention du diabète par l'hygiène de vie", "برنامج نمط حياة صحي للوقاية من السكري"]};
CRM_PLAIN["CKD-RISK"] = CRM_PLAIN["CKD-TEST"];
const CRM_PLANNED = {en: "Checks planned", tr: "Planlanan kontroller", fr: "Examens prévus", ar: "الفحوصات المخططة"};
const CRM_EXAMPLES = {
  htn: {label: "Patient A: hypertension, kidneys never tested", household: {label: "Patient A", clinic: "Family Health Centre (demo)", lang: "Türkçe", group: "Western/other", dist_km: 4, shift_work: false, consent: {family_link: true, social: true, outreach: true}},
    members: [{first: "Mehmet", role: "self", sex: "M", age: 58, bmi: 29.5, sbp: 146, htn: true, bp_med: true, t2d_known: false, prediabetes_told: false, cvd: false, hf: false,
      famhx_t2d_reported: true, hba1c: 5.9, smoke: "cigarette", active: false, noshow_hist: 1, last_kidney_test: "never"}]},
  silent: {label: "Patient B: no diabetes, no hypertension, flagged by the kidney model", household: {label: "Patient B", clinic: "Family Health Centre (demo)", lang: "English", group: "Western/other", dist_km: 9, shift_work: true, consent: {family_link: true, social: true, outreach: true}},
    members: [{first: "Elif", role: "self", sex: "F", age: 71, bmi: 33, sbp: 142, htn: false, bp_med: false, t2d_known: false, prediabetes_told: true, cvd: false, hf: false,
      famhx_t2d_reported: false, hba1c: null, smoke: "none", active: false, noshow_hist: 0, last_kidney_test: "never"}]},
  dm: {label: "Patient C: type 2 diabetes, abnormal kidney result never confirmed", household: {label: "Patient C", clinic: "Family Health Centre (demo)", lang: "Français", group: "Western/other", dist_km: 12, shift_work: false, consent: {family_link: true, social: true, outreach: true}},
    members: [{first: "Samuel", role: "self", sex: "M", age: 64, bmi: 31, sbp: 151, htn: true, bp_med: true, t2d_known: true, prediabetes_told: false, cvd: true, hf: false,
      famhx_t2d_reported: true, hba1c: 7.8, smoke: "none", active: true, noshow_hist: 2, last_kidney_test: "1to2", egfr: 54, uacr: 85}]}};
function crmNewAdult() { return {first: "Patient", role: "self", sex: "F", age: 55, bmi: 28, sbp: 132, htn: false, bp_med: false, t2d_known: false, prediabetes_told: false, cvd: false, hf: false,
  famhx_t2d_reported: false, hba1c: null, smoke: "none", active: true, noshow_hist: 0, last_kidney_test: "never", egfr: null, uacr: null}; }
function crmHeat(st) {
  if (!st) return "";
  const G = ["G1 ≥90", "G2 60–89", "G3a 45–59", "G3b 30–44", "G4 15–29", "G5 <15"], A = ["A1 <30", "A2 30–300", "A3 >300"];
  const HEAT = [[0, 1, 2], [0, 1, 2], [1, 2, 3], [2, 3, 3], [3, 3, 3], [3, 3, 3]], COL = ["var(--good)", "var(--amber)", "#e8743b", "var(--red)"];
  return `<div class="kheat" role="img" aria-label="KDIGO risk heat map, current cell ${st.G || "?"} ${st.A || "?"}"><span></span>${A.map(a => `<b>${a}</b>`).join("")}
    ${G.map((g, gi) => `<b>${g}</b>${[0, 1, 2].map(ai => `<i style="background:${COL[HEAT[gi][ai]]}" class="${gi === st.gi && ai === st.ai ? "on" : ""}"></i>`).join("")}`).join("")}</div>
    <p class="tiny muted">KDIGO 2024 heat map: eGFR category (rows) by albuminuria (columns). The outlined cell is this patient${st.risk != null ? ": " + st.label + " risk, monitor " + st.monitor : ""}.</p>`;
}
const CRM_OUTCOMES = {_: ["Done, result recorded", "Declined"], "CKD-CARE": ["Reviewed, care plan set", "Referred to nephrology", "Declined"], "CKD-CONFIRM": ["Done, result recorded", "Referred to nephrology", "Declined"]};
const NH_CKD = /*__CKD_RESULTS__*/null;
const CKD_COL = {"S.C.O.P.E kidney model": "var(--teal)", "SCORED (published)": "var(--amber)", "Age only": "var(--base)"};
const CKD_SHORT = {"S.C.O.P.E kidney model": "S.C.O.P.E", "SCORED (published)": "SCORED", "Age only": "Age only"};
function renderHomeCRM() {
  const C = NH_CKD, km = C && C.everyone["S.C.O.P.E kidney model"], nd = C && C.without_diabetes;
  const pillars = [
    ["S", "Screening", "KDIGO 2024 and ADA rules check every adult record: who needs a kidney test, a confirmatory test, a diabetes screen or a blood-pressure check."],
    ["C", "Care", "Two calibrated, explainable models: silent chronic kidney disease, developed on NHANES, and 3-year cardiometabolic risk. Each comes with its interval and reasons."],
    ["O", "Orchestration", "One invitation per patient or household, in their language and timed around work. The notice itself carries no health detail."],
    ["P", "Prevention", "Confirm at 3 months, stage on the KDIGO heat map, plan care. A gap closes only when the record shows it."],
    ["E", "Everywhere", "Runs on routine primary-care data with no new device. FHIR R4, any language, rules versioned per country."],
  ].map(([l, t, d]) => `<div class="pillar"><span class="L">${l}</span><b>${t}</b><p>${d}</p></div>`).join("");
  $("#v-home").innerHTML = `
  <div class="hero">
    <div class="hero-glow" aria-hidden="true"></div>
    <h1 class="wordmark" aria-label="S.C.O.P.E"><span>S.C</span><img src="${LOGO_BIG}" alt=""><span>P.E</span></h1>
    <p class="fullname">Screening &amp; Care Orchestration for Prevention Everywhere · cardio-renal-metabolic edition</p>
    <p class="slogan">Find silent kidney disease and undiagnosed diabetes<br>before the first symptom.</p>
    <div class="cta"><a class="btn big" href="#try">Try it with a test patient</a><a class="btn ghost big" href="#evidence">See the evidence on real people</a></div>
  </div>
  <div class="pillars">${pillars}</div>
  <div class="proof">
    <div><span class="v num">${km ? km.auc_optimism_corrected.toFixed(2) : "–"}</span><span class="l">AUC for silent kidney disease, NHANES (optimism-corrected)</span></div>
    <div><span class="v num">${nd ? nd["S.C.O.P.E kidney model"].auc.toFixed(2) : "–"}</span><span class="l">in people without diabetes (SCORED ${nd ? nd["SCORED (published)"].auc.toFixed(2) : "–"})</span></div>
    <div><span class="v num">${C ? pct(C.outside_guideline_groups.share_of_all_cases) : "–"}</span><span class="l">of silent kidney disease sits outside the guideline's test groups</span></div>
    <div><span class="v num">${NH ? NH.undiagnosed_diabetes["S.C.O.P.E model (frozen)"].auc.toFixed(2) : "–"}</span><span class="l">AUC for undiagnosed diabetes, NHANES (FINDRISC ${NH ? NH.undiagnosed_diabetes.FINDRISC.auc.toFixed(2) : "–"})</span></div>
  </div>
  <p class="tiny muted" style="text-align:center">Prototype by OT ENTREPRISE SARL U (Cameroon) · all patients shown are synthetic · validation on public NHANES data</p>`;
}
function ckdEvidenceHTML() {
  const C = NH_CKD; if (!C) return "";
  const K = Object.keys(CKD_COL), E = C.everyone, N = C.without_diabetes, G = C.guideline_rule, O = C.outside_guideline_groups;
  const rows = [["Everyone", `${fmt(E.n)} adults · ${fmt(E.cases)} with silent kidney disease`, E], ["Without diabetes", `${fmt(N.n)} adults · ${fmt(N.cases)} cases`, N]]
    .map(([label, sub, o]) => ({label, sub, scores: K.map(k => [CKD_SHORT[k], o[k].auc, o[k].auc_ci, CKD_COL[k]])}));
  const groups = Object.entries(C.by_group).map(([g, v]) => ({label: g, sub: `n = ${fmt(v.n)} · ${v.cases} cases`, scores: K.map(k => [CKD_SHORT[k], v[k], null, CKD_COL[k]])}));
  const cal = C.calibration_by_decile, cmx = Math.max(...cal.map(c => Math.max(c.observed, c.predicted)));
  const calBars = `<div class="tr-dec" role="img" aria-label="Observed against predicted kidney disease by decile">${cal.map((c, i) => `<div class="tr-decc"><span class="num tiny">${pct(c.observed, 0)}</span><i style="height:${Math.max(2, c.observed / cmx * 140)}px;position:relative" title="Decile ${i + 1}: observed ${pct(c.observed, 1)}, predicted ${pct(c.predicted, 1)}"><s style="position:absolute;left:-2px;right:-2px;bottom:${c.predicted / cmx * 140 - (c.observed / cmx * 140)}px;border-top:2px dashed var(--ink);text-decoration:none"></s></i><span class="tiny muted">${i + 1}</span></div>`).join("")}</div>`;
  return `
  <div style="display:grid;gap:8px"><span class="eyebrow">Silent chronic kidney disease</span><h2>Finds silent kidney disease from the record alone, including in people the guideline never tests</h2>
    <p class="lede">The kidney model uses only what a primary-care record holds before any kidney test: age, sex, BMI, blood pressure, diagnosed hypertension and its treatment, diabetes or prediabetes, heart disease, heart failure and smoking. It does not use race. It was developed and validated on ${fmt(C.flow.analysed)} adults in NHANES 2017–2020 who had never been told they had kidney disease. The outcome is eGFR below 60 (CKD-EPI 2021) or UACR of 30 mg/g or more. The comparator is SCORED, the published score for occult renal disease.</p></div>
  <div class="kpis">
    <div class="kpi"><span class="v num">${E["S.C.O.P.E kidney model"].auc_optimism_corrected.toFixed(2)}</span><span class="l">AUC in everyone, optimism-corrected (SCORED ${E["SCORED (published)"].auc.toFixed(2)})</span></div>
    <div class="kpi"><span class="v num">${N["S.C.O.P.E kidney model"].auc.toFixed(2)}</span><span class="l">AUC in people without diabetes, 95% CI ${N["S.C.O.P.E kidney model"].auc_ci.map(x => x.toFixed(2)).join("–")} (SCORED ${N["SCORED (published)"].auc.toFixed(2)})</span></div>
    <div class="kpi"><span class="v num">${pct(O.share_of_all_cases)}</span><span class="l">of silent kidney disease is in people with no diabetes, hypertension or heart disease: the guideline never tests them</span></div>
    <div class="kpi"><span class="v num">${pct(O.prevalence_in_model_top20)}</span><span class="l">have kidney disease among the top 20% the model flags in that group (${pct(O.weighted_prevalence)} on average)</span></div></div>
  <div class="grid2">
    <div class="panel"><h3>Discrimination, with 95% intervals</h3><p class="small muted" style="margin-bottom:8px">Survey-weighted; intervals from bootstrap replicates that resample primary sampling units within strata.</p>
      ${aucChart(rows, .55, .9)}<div class="legend">${K.map(k => `<span><i style="background:${CKD_COL[k]}"></i>${CKD_SHORT[k]}</span>`).join("")}</div></div>
    <div class="panel" style="display:grid;gap:10px;align-content:start"><h3>Against the guideline rule</h3>
      <p class="small">"Test everyone with diabetes, hypertension or heart disease" tests <b>${pct(G.fraction_tested)}</b> of adults and finds <b>${pct(G.sensitivity)}</b> of silent kidney disease. Testing the same number of people by model risk finds <b>${pct(G.model_sensitivity_same_volume)}</b>.</p>
      <h3 style="margin-top:6px">Calibration</h3><p class="small muted">Observed share with kidney disease in each tenth of predicted risk (bars), against the predicted share (dashed line).</p>${calBars}</div></div>
  <div class="panel"><h3>Does it work equally well for each group?</h3><p class="small muted" style="margin-bottom:8px">AUC within each NHANES race and ethnicity group (groups with at least 25 cases). Race is not an input.</p>${aucChart(groups, .55, .9)}</div>
  <div class="panel" style="display:grid;gap:8px"><h3>Limits</h3><ul class="rules">${C.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>
    <p class="tiny muted">Code: <a href="https://github.com/ManOfGenius/scope-future-health/blob/main/validation/ckd_nhanes.py" target="_blank" rel="noopener">validation/ckd_nhanes.py</a>. Data: ${esc(C.data)}.</p></div>
  <hr style="border:0;border-top:1px solid var(--line);margin:8px 0">`;
}
if (CRM) {
  document.querySelectorAll("nav.tabs a").forEach(a => { if (!["#home", "#try", "#evidence"].includes(a.getAttribute("href"))) a.remove(); });
  document.title = "S.C.O.P.E · cardio-renal-metabolic";
  const bt = document.getElementById("brand-tag"); if (bt) bt.textContent = "Cardio-renal-metabolic prevention";
}
