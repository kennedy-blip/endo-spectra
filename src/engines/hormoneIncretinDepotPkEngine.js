/**
 * hormoneIncretinDepotPkEngine.js
 * Pure ES2024 — Multi-ester HRT / TRT & GLP-1/GIP incretin flip-flop depot
 * superposition pharmacokinetics C(t), steady-state peak/trough/PTF analytics,
 * Quemada–Einstein–Roscoe whole-blood viscosity & erythrocytosis shield,
 * GLP-1 lean-mass preservation (FFM sarcopenia) architect.
 */

/* ────────────────────────────────────────────────────────────────────────────
 * FORMULATION LIBRARY (10 clinical endocrine & incretin products)
 * ──────────────────────────────────────────────────────────────────────────── */

export const FORMULATIONS = Object.freeze([
  // Estrogen HRT
  { id: 'e_valerate', label: 'Estradiol Valerate IM/SubQ', family: 'estrogen', tHalfAbsDays: 3.5, esterFactor: 0.764, defaultDoseMg: 10, defaultIntervalDays: 14, vdL: 45, bioavailability: 0.96, tmaxDays: 1.8, icon: '🩷' },
  { id: 'e_cypionate', label: 'Estradiol Cypionate', family: 'estrogen', tHalfAbsDays: 5.0, esterFactor: 0.686, defaultDoseMg: 5, defaultIntervalDays: 14, vdL: 45, bioavailability: 0.96, tmaxDays: 2.4, icon: '🩷' },
  { id: 'e_patch', label: 'Estradiol Transdermal Patch', family: 'estrogen', tHalfAbsDays: 1.4, esterFactor: 1.0, defaultDoseMg: 2, defaultIntervalDays: 3.5, vdL: 45, bioavailability: 0.82, tmaxDays: 1.2, icon: '🩹' },
  // Androgen TRT
  { id: 't_cypionate', label: 'Testosterone Cypionate', family: 'androgen', tHalfAbsDays: 5.0, esterFactor: 0.699, defaultDoseMg: 140, defaultIntervalDays: 14, vdL: 55, bioavailability: 0.97, tmaxDays: 2.5, icon: '💪' },
  { id: 't_enanthate', label: 'Testosterone Enanthate', family: 'androgen', tHalfAbsDays: 4.5, esterFactor: 0.720, defaultDoseMg: 140, defaultIntervalDays: 14, vdL: 55, bioavailability: 0.97, tmaxDays: 2.2, icon: '💪' },
  { id: 't_propionate', label: 'Testosterone Propionate', family: 'androgen', tHalfAbsDays: 0.8, esterFactor: 0.837, defaultDoseMg: 100, defaultIntervalDays: 3.5, vdL: 55, bioavailability: 0.97, tmaxDays: 0.5, icon: '⚡' },
  { id: 't_undecanoate', label: 'Testosterone Undecanoate', family: 'androgen', tHalfAbsDays: 20.9, esterFactor: 0.632, defaultDoseMg: 1000, defaultIntervalDays: 90, vdL: 60, bioavailability: 0.95, tmaxDays: 14, icon: '🐢' },
  // Incretins
  { id: 'semaglutide', label: 'Semaglutide SubQ (GLP-1)', family: 'incretin', tHalfAbsDays: 7.0, esterFactor: 1.0, defaultDoseMg: 1.0, defaultIntervalDays: 7, vdL: 12, bioavailability: 0.89, tmaxDays: 2.0, icon: '💉' },
  { id: 'tirzepatide', label: 'Tirzepatide SubQ (GIP/GLP-1)', family: 'incretin', tHalfAbsDays: 5.0, esterFactor: 1.0, defaultDoseMg: 7.5, defaultIntervalDays: 7, vdL: 10.5, bioavailability: 0.80, tmaxDays: 1.5, icon: '💉' },
  { id: 'retatrutide', label: 'Retatrutide SubQ (GIP/GLP-1/Gcg)', family: 'incretin', tHalfAbsDays: 6.0, esterFactor: 1.0, defaultDoseMg: 4, defaultIntervalDays: 7, vdL: 11, bioavailability: 0.85, tmaxDays: 1.8, icon: '🧪' },
]);

export const INTERVAL_OPTIONS = Object.freeze([
  { id: 'EOD', days: 2, label: 'EOD (2 d)' },
  { id: 'Q3.5D', days: 3.5, label: 'Q3.5D (Twice weekly)' },
  { id: 'Q5D', days: 5, label: 'Q5D' },
  { id: 'Q7D', days: 7, label: 'Q7D (Weekly)' },
  { id: 'Q10D', days: 10, label: 'Q10D' },
  { id: 'Q14D', days: 14, label: 'Q14D (Biweekly)' },
  { id: 'Q21D', days: 21, label: 'Q21D' },
  { id: 'Q28D', days: 28, label: 'Q28D (Monthly)' },
]);

/**
 * Flip-flop one-compartment extravascular kinetics for a single bolus at t=0:
 *   C(t) = F·D·f_ester·ka / (Vd·(ka − ke)) · (e^(−ke·t) − e^(−ka·t))
 * ke = ln2 / t½_elim; ka = ln2 / t½_abs (flip-flop: absorption is rate-limiting).
 */
export function singleDoseC(tDays, {
  doseMg, bioavailability = 0.95, esterFactor = 1, vdL = 50,
  tHalfAbsDays = 5, tHalfElimDays = 0.7,
}) {
  if (tDays < 0) return 0;
  const ke = Math.LN2 / tHalfElimDays;
  const ka = Math.LN2 / tHalfAbsDays;
  const F = bioavailability;
  const D = doseMg;
  let val;
  if (Math.abs(ka - ke) < 1e-9) {
    // Equal-rate limit: C(t) = F·D·f/Vd · ka·t·e^(−ka·t)
    val = ((F * D * esterFactor) / vdL) * ka * tDays * Math.exp(-ka * tDays);
  } else {
    const pref = (F * D * esterFactor * ka) / (vdL * (ka - ke));
    val = pref * (Math.exp(-ke * tDays) - Math.exp(-ka * tDays));
  }
  return Math.max(0, val);
}

/**
 * Multi-bolus superposition across arbitrary τ:
 *   C(t) = Σ_{m=0}^{⌊t/τ⌋} singleDoseC(t − m·τ) + C_endogenous
 * Includes optional titration schedule: dose array per interval index.
 */
export function superpositionC({
  formulation,
  doseMg,
  intervalDays,
  horizonDays = 90,
  stepDays = 0.25,
  cEndogenous = 0,
  tHalfElimDays = 0.7,
  doses = null, // optional array of per-bolus dose overrides
  vdOverride = null,
  kaOverride = null, // days⁻¹ style: given as t½ abs override instead
} = {}) {
  const f = formulation;
  const vd = vdOverride ?? f.vdL;
  const tHalfAbs = kaOverride ?? f.tHalfAbsDays;
  const nPoints = Math.floor(horizonDays / stepDays) + 1;
  const t = new Float64Array(nPoints);
  const c = new Float64Array(nPoints);

  for (let i = 0; i < nPoints; i++) {
    const ti = i * stepDays;
    t[i] = ti;
    const mMax = Math.floor(ti / intervalDays + 1e-9);
    let sum = 0;
    for (let m = 0; m <= mMax; m++) {
      const d = doses?.[m] ?? doseMg;
      if (d <= 0) continue;
      sum += singleDoseC(ti - m * intervalDays, {
        doseMg: d,
        bioavailability: f.bioavailability,
        esterFactor: f.esterFactor,
        vdL: vd,
        tHalfAbsDays: tHalfAbs,
        tHalfElimDays,
      });
    }
    c[i] = sum + cEndogenous;
  }
  return { t, c };
}

/**
 * Steady-state analytics: Cmax,ss / Cmin,ss / Cavg,ss / PTF% / t90ss / accumulation ratio.
 * Computed over the LAST full dosing interval (quasi-steady-state).
 */
export function steadyStateMetrics({ t, c, intervalDays, formulation }) {
  const n = t.length;
  const lastDoseTime = Math.floor(Math.max(...t) / intervalDays) * intervalDays;
  const idx = [];
  for (let i = 0; i < n; i++) if (t[i] >= lastDoseTime - 1e-9 && t[i] <= lastDoseTime + intervalDays + 1e-9) idx.push(i);
  if (idx.length < 2) {
    // fall back: use last 25% of curve
    const start = Math.floor(n * 0.75);
    for (let i = start; i < n; i++) idx.push(i);
  }
  let cmax = -Infinity;
  let cmin = Infinity;
  let area = 0;
  for (let k = 0; k < idx.length; k++) {
    const i = idx[k];
    if (c[i] > cmax) cmax = c[i];
    if (c[i] < cmin) cmin = c[i];
    if (k > 0) area += ((c[idx[k - 1]] + c[i]) / 2) * (t[i] - t[idx[k - 1]]);
  }
  const span = t[idx[idx.length - 1]] - t[idx[0]] || intervalDays;
  const cavg = area / span;
  const ptf = cavg > 0 ? ((cmax - cmin) / cavg) * 100 : 0;

  // Time to 90% steady state ≈ 3.32 × t½ of the slowest process
  const tHalfAbs = formulation.tHalfAbsDays;
  const t90ss = 3.32 * tHalfAbs;
  const accumRatio = 1 / (1 - Math.exp(-Math.LN2 * intervalDays / tHalfAbs));

  // Peak & trough times within last interval
  let tmax = t[idx[0]];
  let cmaxVal = -Infinity;
  for (const i of idx) {
    if (c[i] > cmaxVal) {
      cmaxVal = c[i];
      tmax = t[i];
    }
  }

  return {
    cmaxSs: cmax,
    cminSs: cmin,
    cavgSs: cavg,
    ptfPct: ptf,
    t90ssDays: t90ss,
    accumulationRatio: accumRatio,
    tmaxLastInterval: tmax,
    cmaxLastInterval: cmaxVal,
    lastDoseTime,
  };
}

/**
 * Head-to-head protocol comparison: e.g. 140 mg Q14D vs 35 mg Q3.5D.
 * Returns PTF reduction % demonstrating peak/trough crash elimination.
 */
export function compareProtocols({ formulation, totalWeeklyMg, protocols }) {
  const results = protocols.map((p) => {
    const dose = (totalWeeklyMg * p.days) / 7;
    const { t, c } = superpositionC({
      formulation, doseMg: dose, intervalDays: p.days, horizonDays: 90, stepDays: 0.25,
    });
    const ss = steadyStateMetrics({ t, c, intervalDays: p.days, formulation });
    return { ...p, doseMg: dose, ss, curve: { t, c } };
  });
  if (results.length >= 2) {
    const base = results[0].ss.ptfPct;
    for (const r of results) {
      r.ptfReductionVsFirst = base > 0 ? ((base - r.ss.ptfPct) / base) * 100 : 0;
    }
  }
  return results;
}

/* ────────────────────────────────────────────────────────────────────────────
 * ERYTHROCYTOSIS — QUEMADA / EINSTEIN–ROSCOE WHOLE-BLOOD VISCOSITY
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Quemada relative viscosity: η_r = (1 − kQ·Hct/2)^−2  with
 * kQ = 1.03 + 0.027·Hct + 0.000283·Hct² (Hct in fraction or % scaled below).
 * Absolute: η_blood = η_plasma · η_r; η_plasma ≈ 1.2 cP at 37 °C.
 * Low-shear vs high-shear: kQ varies slightly with shear — we model both.
 */
export function quemadaViscosity({ hematocritPct, fibrinogenGdl = 3.0, plasmaViscosityCp = 1.2, shear = 'low' } = {}) {
  const H = Math.min(0.75, Math.max(0.20, hematocritPct / 100));
  const shearAdjust = shear === 'high' ? 0.94 : shear === 'low' ? 1.06 : 1.0;
  const hctPct = H * 100;
  const kQ = (1.03 + 0.027 * hctPct + 0.000283 * hctPct ** 2) * shearAdjust;
  const fibrinogenFactor = 1 + (fibrinogenGdl - 3.0) * 0.04;
  // Quemada single-term saturates as kQ·H/2 → 1; clamp the denominator so
  // extreme Hct (≥ 54%) maps to a finite, monotonically rising viscosity.
  const denom = Math.max(0.15, 1 - (kQ * H) / 2);
  const etaRel = Math.pow(denom, -2);
  const etaBlood = plasmaViscosityCp * etaRel * fibrinogenFactor;

  let risk = 'Normal viscosity';
  let flag = false;
  if (hematocritPct > 54) {
    risk = 'HYPERVISCOSITY ALERT — Endocrine Society Hct > 54%: secondary polycythemia / thrombotic risk';
    flag = true;
  } else if (hematocritPct > 52) {
    risk = 'Borderline erythrocytosis — reassess TRT dose, consider phlebotomy';
    flag = true;
  } else if (hematocritPct > 50) {
    risk = 'Upper-normal — monitor q3mo';
  }

  // Therapeutic phlebotomy estimate: each 500 mL whole-blood draw ≈ 2–3% Hct reduction
  const targetHct = 50;
  const hctDelta = Math.max(0, hematocritPct - targetHct);
  const phlebotomySessions = Math.ceil(hctDelta / 2.5);

  return {
    etaBloodCp: round2(etaBlood),
    etaRel: round3(etaRel),
    hematocritPct,
    fibrinogenGdl,
    risk,
    flag,
    phlebotomySessions,
    phlebotomyVolumeMl: phlebotomySessions * 500,
    recommendation: flag
      ? `Hold/reduce dose, hydrate, consider ${phlebotomySessions}× therapeutic phlebotomy (500 mL) until Hct < 50%.`
      : 'Hematocrit in safe range on current regimen.',
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * GLP-1 FFM SARCOPENIA SHIELD (Lean-Mass Preservation)
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Target dietary protein 1.6–2.2 g/kg IBW + resistance training stimulus to prevent
 * losing 25–40% of total weight loss as lean mass.
 */
export function ffmPreservationPlan({
  currentWeightKg, heightCm, sex = 'female', weeklyLossRateKg = 0.6,
  proteinPerKg = 1.8, resistanceSessionsPerWeek = 3, fatFreeMassPct = 0.55,
} = {}) {
  const heightM = heightCm / 100;
  const ibwMale = 50 + 2.3 * ((heightM * 39.37) - 60);
  const ibwFemale = 45.5 + 2.3 * ((heightM * 39.37) - 60);
  const ibw = sex === 'male' ? ibwMale : ibwFemale;
  const bmi = currentWeightKg / (heightM * heightM);

  const proteinG = proteinPerKg * ibw;
  const proteinPerMeal = proteinG / 3;
  // Expected lean loss without intervention: 25–40% of weight lost
  const weeklyWeightLoss = weeklyLossRateKg;
  const leanLossWithout = weeklyWeightLoss * 0.325; // midpoint 32.5%
  const leanLossWith = weeklyWeightLoss * 0.18; // with protein + training ~18%
  const leanSavedPerWeek = leanLossWithout - leanLossWith;

  return {
    ibw: round1(ibw),
    bmi: round1(bmi),
    proteinTargetG: Math.round(proteinG),
    proteinPerMealG: Math.round(proteinPerMeal),
    resistanceSessionsPerWeek,
    leanLossWithoutStrategyKg: round2(leanLossWithout),
    leanLossWithStrategyKg: round2(leanLossWith),
    leanMassSavedPerWeekKg: round2(leanSavedPerWeek),
    monthsToSaveKg: leanSavedPerWeek > 0 ? round1(4 / leanSavedPerWeek) : 0,
    currentFfmKg: round1(currentWeightKg * fatFreeMassPct),
    advice:
      `Aim ${proteinPerKg} g/kg IBW = ${Math.round(proteinG)} g/day spread across 3 meals ` +
      `(${Math.round(proteinPerMeal)} g each, leucine-rich) + ${resistanceSessionsPerWeek}× resistance ` +
      `training/week. This preserves ~${round2(leanSavedPerWeek)} kg extra lean mass per month vs. diet alone.`,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * PRESETS & HELPERS
 * ──────────────────────────────────────────────────────────────────────────── */

export const PK_PRESETS = Object.freeze([
  {
    id: 'trt_q14_vs_q35',
    label: 'TRT Micro-dosing: 140 mg Q14D vs 35 mg Q3.5D (Cypionate)',
    icon: '💪',
    config: { formulationId: 't_cypionate', totalWeeklyMg: 70, compare: [{ days: 14, label: 'Q14D 140 mg' }, { days: 3.5, label: 'Q3.5D 35 mg' }] },
  },
  {
    id: 'e_hrt',
    label: 'Estradiol Valerate HRT 10 mg Q14D Depot',
    icon: '🩷',
    config: { formulationId: 'e_valerate', doseMg: 10, intervalDays: 14 },
  },
  {
    id: 'sema',
    label: 'Semaglutide 1 mg Q7D Titration Steady State',
    icon: '💉',
    config: { formulationId: 'semaglutide', doseMg: 1.0, intervalDays: 7, tHalfElimDays: 7.0 },
  },
  {
    id: 'tirz',
    label: 'Tirzepatide 7.5 mg Q7D GIP/GLP-1',
    icon: '🧬',
    config: { formulationId: 'tirzepatide', doseMg: 7.5, intervalDays: 7, tHalfElimDays: 5.0 },
  },
  {
    id: 'undecanoate',
    label: 'Testosterone Undecanoate 1000 mg Q90D Ultra-Depot',
    icon: '🐢',
    config: { formulationId: 't_undecanoate', doseMg: 1000, intervalDays: 90, horizonDays: 270 },
  },
  {
    id: 'prop',
    label: 'Testosterone Propionate 100 mg Q3.5D Fast Flip-Flop',
    icon: '⚡',
    config: { formulationId: 't_propionate', doseMg: 100, intervalDays: 3.5 },
  },
]);

export function getFormulation(id) {
  return FORMULATIONS.find((f) => f.id === id) ?? FORMULATIONS[3];
}

function round1(v) { return Math.round(v * 10) / 10; }
function round2(v) { return Math.round(v * 100) / 100; }
function round3(v) { return Math.round(v * 1000) / 1000; }

export default {
  FORMULATIONS,
  INTERVAL_OPTIONS,
  singleDoseC,
  superpositionC,
  steadyStateMetrics,
  compareProtocols,
  quemadaViscosity,
  ffmPreservationPlan,
  PK_PRESETS,
  getFormulation,
};
