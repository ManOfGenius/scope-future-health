"""
Silent chronic kidney disease (CKD): a record-based risk model developed and validated on real people
(NHANES 2017–March 2020, pre-pandemic), compared with the published SCORED score, age alone, and the
guideline rule "test people with diabetes, hypertension or cardiovascular disease" (KDIGO 2024 risk groups).

Population: adults 20–80 who have NOT been told they have weak or failing kidneys and are not on dialysis,
with serum creatinine and urine albumin–creatinine ratio (UACR) measured.
Outcome (silent CKD): eGFR < 60 mL/min/1.73 m² (CKD-EPI 2021, race-free) or UACR ≥ 30 mg/g.
(One measurement: NHANES has no repeat test 3 months later, so this is "laboratory evidence of CKD".)

Predictors are only what a primary-care record holds WITHOUT a kidney test: age, sex, BMI, measured systolic BP,
diagnosed hypertension and its treatment, diagnosed diabetes, told prediabetes, cardiovascular disease, heart
failure, smoking. Race is not used (the eGFR equation is race-free, and so is the model).

Validation: survey-weighted (WTMECPRP). Optimism-corrected AUC by bootstrap refitting (Harrell), 95% intervals by
PSU-within-stratum bootstrap; results in everyone and in people WITHOUT diabetes, and by group.

Usage: python validation/ckd_nhanes.py <folder with P_*.xpt> -> validation/ckd_results.json, data/ckd_model.json
Files: P_DEMO P_BIOPRO P_ALB_CR P_KIQ_U P_DIQ P_BMX P_BPQ P_BPXO P_MCQ P_SMQ
"""
import json, sys, warnings
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression

warnings.filterwarnings("ignore")
ROOT = Path(__file__).resolve().parents[1]
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "validation" / "nhanes"


def rd(name):
    hits = sorted(SRC.glob(f"*{name}.xpt")) + sorted(SRC.glob(f"*{name}.XPT"))
    if not hits: sys.exit(f"missing {name}.xpt in {SRC}")
    return pd.read_sas(hits[0], format="xport")


df = rd("P_DEMO")[["SEQN", "RIAGENDR", "RIDAGEYR", "RIDRETH3", "WTMECPRP", "SDMVPSU", "SDMVSTRA"]]
for n, cols in [("P_BIOPRO", ["LBXSCR"]), ("P_ALB_CR", ["URDACT"]), ("P_KIQ_U", ["KIQ022", "KIQ025"]),
                ("P_DIQ", ["DIQ010", "DIQ160"]), ("P_BMX", ["BMXBMI"]), ("P_BPQ", ["BPQ020", "BPQ040A"]),
                ("P_BPXO", ["BPXOSY1", "BPXOSY2", "BPXOSY3"]),
                ("P_MCQ", ["MCQ160B", "MCQ160C", "MCQ160D", "MCQ160E", "MCQ160F"]), ("P_SMQ", ["SMQ040"])]:
    t = rd(n); df = df.merge(t[["SEQN"] + [c for c in cols if c in t.columns]], on="SEQN", how="left")

flow = {"participants": len(df)}
pop = df[(df.RIDAGEYR >= 20)]; flow["aged_20_plus"] = len(pop)
pop = pop[(pop.KIQ022 != 1) & (pop.KIQ025 != 1)]; flow["not_told_kidney_disease"] = len(pop)
pop = pop[pop.LBXSCR.notna() & pop.URDACT.notna() & pop.BMXBMI.notna() & (pop.WTMECPRP > 0)].copy()
pop["sbp"] = pop[["BPXOSY1", "BPXOSY2", "BPXOSY3"]].mean(axis=1)
pop = pop[pop.sbp.notna()].copy(); flow["analysed"] = len(pop)

yes = lambda s: (s == 1).astype(float)
female = pop.RIAGENDR == 2
k = np.where(female, 0.7, 0.9); a = np.where(female, -0.241, -0.302); r = pop.LBXSCR / k
pop["egfr"] = 142 * np.minimum(r, 1) ** a * np.maximum(r, 1) ** -1.2 * 0.9938 ** pop.RIDAGEYR * np.where(female, 1.012, 1.0)
pop["y"] = ((pop.egfr < 60) | (pop.URDACT >= 30)).astype(int)
pop["y_g"] = (pop.egfr < 60).astype(int)           # reduced filtration
pop["y_a"] = (pop.URDACT >= 30).astype(int)        # albuminuria

pop["dm"] = yes(pop.DIQ010)
pop["htn"] = yes(pop.BPQ020)
pop["cvd"] = ((pop[["MCQ160C", "MCQ160D", "MCQ160E", "MCQ160F"]] == 1).any(axis=1)).astype(float)
pop["chf"] = yes(pop.MCQ160B)
X = pd.DataFrame({
    "age_per10": (pop.RIDAGEYR - 50) / 10,
    "age_sq": ((pop.RIDAGEYR - 50) / 10) ** 2,
    "female": female.astype(float),
    "bmi_per5": (pop.BMXBMI - 28) / 5,
    "sbp_per10": (pop.sbp - 125) / 10,
    "hypertension": pop.htn,
    "bp_medication": yes(pop.BPQ040A),
    "diabetes": pop.dm,
    "prediabetes_told": yes(pop.DIQ160),
    "cardiovascular_disease": pop.cvd,
    "heart_failure": pop.chf,
    "current_smoker": pop.SMQ040.isin([1, 2]).astype(float),
}, index=pop.index)
LABELS = {"age_per10": "Age", "age_sq": "Age (curve)", "female": "Female", "bmi_per5": "BMI", "sbp_per10": "Systolic blood pressure",
          "hypertension": "Diagnosed hypertension", "bp_medication": "On blood-pressure medication", "diabetes": "Diagnosed diabetes",
          "prediabetes_told": "Told prediabetes", "cardiovascular_disease": "Heart disease or stroke", "heart_failure": "Heart failure",
          "current_smoker": "Current smoker"}
FEATS = list(X.columns)
y = pop.y.values; w = pop.WTMECPRP.values; Xv = X.values


def fit(Xm, ym, wm):
    m = LogisticRegression(C=1.0, max_iter=2000)
    m.fit(Xm, ym, sample_weight=wm / wm.mean())
    return m


def wauc(y, s, w):
    o = np.argsort(s, kind="mergesort"); y, s, w = y[o], s[o], w[o]
    wp, wn = w * (y == 1), w * (y == 0); auc = cum = 0.0; i = 0
    while i < len(s):
        j = i
        while j < len(s) and s[j] == s[i]: j += 1
        p, n = wp[i:j].sum(), wn[i:j].sum(); auc += p * (cum + n / 2); cum += n; i = j
    return auc / (wp.sum() * wn.sum())


def capture(y, s, w, frac):
    o = np.argsort(-s, kind="mergesort"); cw = np.cumsum(w[o]); k = cw <= frac * w.sum()
    return float((w[o][k] * y[o][k]).sum() / (w * y).sum())


model = fit(Xv, y, w)
pop["s_model"] = model.predict_proba(Xv)[:, 1]
age = pop.RIDAGEYR
scored = np.select([age < 50, age < 60, age < 70], [0, 2, 3], 4) + female.astype(int) + pop.htn + pop.dm + pop.cvd + pop.chf
pop["s_scored"] = scored.astype(float)   # SCORED without anaemia, peripheral vascular disease and proteinuria (not in a pre-test record)
pop["s_age"] = age.astype(float)
pop["s_rule"] = ((pop.dm == 1) | (pop.htn == 1) | (pop.cvd == 1) | (pop.chf == 1)).astype(float)   # KDIGO risk groups
SC = {"S.C.O.P.E kidney model": "s_model", "SCORED (published)": "s_scored", "Age only": "s_age"}

rng = np.random.default_rng(2027)
strata = pop.groupby("SDMVSTRA").SDMVPSU.unique().to_dict()
sv, pv = pop.SDMVSTRA.values, pop.SDMVPSU.values


def boot_idx():
    parts = []
    for st, psus in strata.items():
        for p in rng.choice(psus, size=len(psus), replace=True): parts.append(np.flatnonzero((sv == st) & (pv == p)))
    return np.concatenate(parts)


# Optimism correction (Harrell): refit on each bootstrap sample, score on that sample and on the original
B = 200
opt, boot_coefs, boots = [], [], {k: [] for k in SC}
nodm = (pop.dm == 0).values
boots_nodm = {k: [] for k in SC}
for b in range(B):
    ix = boot_idx(); mb = fit(Xv[ix], y[ix], w[ix])
    boot_coefs.append(list(mb.coef_[0]) + [float(mb.intercept_[0])])
    opt.append(wauc(y[ix], mb.predict_proba(Xv[ix])[:, 1], w[ix]) - wauc(y, mb.predict_proba(Xv)[:, 1], w))
    for k, c in SC.items():
        boots[k].append(wauc(y[ix], pop[c].values[ix], w[ix]))
        m = nodm[ix]
        boots_nodm[k].append(wauc(y[ix][m], pop[c].values[ix][m], w[ix][m]))
optimism = float(np.mean(opt))


def summary(mask):
    yy, ww = y[mask], w[mask]
    res = {"n": int(mask.sum()), "cases": int(yy.sum()), "weighted_prevalence": float((ww * yy).sum() / ww.sum())}
    for k, c in SC.items():
        s = pop[c].values[mask]
        res[k] = {"auc": wauc(yy, s, ww), "top10": capture(yy, s, ww, .10), "top20": capture(yy, s, ww, .20)}
    return res


allp = summary(np.ones(len(pop), bool)); nd = summary(nodm)
for k in SC:
    allp[k]["auc_ci"] = [float(x) for x in np.percentile(boots[k], [2.5, 97.5])]
    nd[k]["auc_ci"] = [float(x) for x in np.percentile(boots_nodm[k], [2.5, 97.5])]
allp["S.C.O.P.E kidney model"]["auc_optimism_corrected"] = allp["S.C.O.P.E kidney model"]["auc"] - optimism

# Guideline rule vs model at the same testing volume
rule = pop.s_rule.values == 1
frac_tested = float((w * rule).sum() / w.sum())
rule_sens = float((w * y * rule).sum() / (w * y).sum())
model_sens_same = capture(y, pop.s_model.values, w, frac_tested)
# Silent CKD outside the guideline's risk groups (no diabetes, hypertension or CVD): what the rule never tests
out = ~rule
out_res = {"share_of_all_cases": float((w * y * out).sum() / (w * y).sum()),
           "weighted_prevalence": float((w * y * out).sum() / (w * out).sum()),
           "n": int(out.sum()), "cases": int(y[out].sum()),
           "model_auc": wauc(y[out], pop.s_model.values[out], w[out]),
           "model_top20_capture": capture(y[out], pop.s_model.values[out], w[out], .20),
           "prevalence_in_model_top20": None}
o = np.argsort(-pop.s_model.values[out]); wo, yo = w[out][o], y[out][o]; kk = np.cumsum(wo) <= .2 * wo.sum()
out_res["prevalence_in_model_top20"] = float((wo[kk] * yo[kk]).sum() / wo[kk].sum())
CUT = round(float(pop.s_model.values[out][o][kk][-1]), 3)   # risk at the top-20% line outside the guideline groups
out_res["risk_cut_top20"] = CUT

GROUPS = {1: "Mexican American", 2: "Other Hispanic", 3: "Non-Hispanic White", 4: "Non-Hispanic Black", 6: "Non-Hispanic Asian", 7: "Other or multiracial"}
by_group = {}
for code, name in GROUPS.items():
    g = (pop.RIDRETH3 == code).values
    if y[g].sum() >= 25:
        by_group[name] = {"n": int(g.sum()), "cases": int(y[g].sum()), **{k: round(wauc(y[g], pop[c].values[g], w[g]), 3) for k, c in SC.items()}}

# calibration by decile (weighted observed vs predicted)
q = pd.qcut(pop.s_model.rank(method="first"), 10, labels=False).values
calib = [{"predicted": float((w[q == d] * pop.s_model.values[q == d]).sum() / w[q == d].sum()),
          "observed": float((w[q == d] * y[q == d]).sum() / w[q == d].sum())} for d in range(10)]

out_json = {
    "data": "NHANES 2017-March 2020 pre-pandemic (CDC/NCHS), public-use files",
    "outcome": "eGFR < 60 (CKD-EPI 2021) or UACR >= 30 mg/g, in adults not told of kidney disease",
    "flow": flow,
    "everyone": allp, "without_diabetes": nd,
    "optimism": optimism,
    "guideline_rule": {"fraction_tested": frac_tested, "sensitivity": rule_sens, "model_sensitivity_same_volume": model_sens_same},
    "outside_guideline_groups": out_res,
    "components": {"reduced_egfr_prevalence": float((w * pop.y_g).sum() / w.sum()), "albuminuria_prevalence": float((w * pop.y_a).sum() / w.sum())},
    "by_group": by_group, "calibration_by_decile": calib,
    "notes": ["Single measurement: NHANES has no confirmatory test at 3 months, so cases are laboratory evidence of CKD.",
              "Developed and validated on the same survey; optimism-corrected by 200 bootstrap refits. External validation is pending.",
              "SCORED is scored without anaemia, peripheral vascular disease and proteinuria, which a record without a kidney test does not hold.",
              "Race is not a predictor; eGFR uses the race-free CKD-EPI 2021 equation.",
              "Survey-weighted (WTMECPRP); 95% intervals from PSU-within-stratum bootstrap."]}
(ROOT / "validation" / "ckd_results.json").write_text(json.dumps(out_json, indent=1))
mdl = {"features": FEATS, "labels": [LABELS[f] for f in FEATS], "coef": [float(c) for c in model.coef_[0]],
       "intercept": float(model.intercept_[0]), "means": [float(X[f].mean()) for f in FEATS],
       "prevalence": float((w * y).sum() / w.sum()), "boot": [[round(c, 4) for c in b] for b in boot_coefs],
       "centering": {"age": 50, "bmi": 28, "sbp": 125}, "source": "NHANES 2017-2020, developed by S.C.O.P.E"}
mdl["cut"] = CUT
(ROOT / "data" / "ckd_model.json").write_text(json.dumps(mdl))
print(json.dumps({k: out_json[k] for k in ("flow", "optimism", "guideline_rule", "outside_guideline_groups", "components")}, indent=1))
for lab, r in (("everyone", allp), ("without diabetes", nd)):
    print(f"\n{lab}: n={r['n']} cases={r['cases']} prev={r['weighted_prevalence']:.3f}")
    for k in SC: print(f"  {k:26s} AUC {r[k]['auc']:.3f} ({r[k]['auc_ci'][0]:.3f}-{r[k]['auc_ci'][1]:.3f}) top10 {r[k]['top10']:.3f} top20 {r[k]['top20']:.3f}")
print("optimism-corrected model AUC", allp["S.C.O.P.E kidney model"]["auc_optimism_corrected"])
print(json.dumps(by_group, indent=0))
print("coef", dict(zip(FEATS, np.round(model.coef_[0], 3))))
