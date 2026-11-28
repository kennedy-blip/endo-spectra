/**
 * hpaCortisolSteroidEngine.js
 * Pure ES2024 — Coupled CRH–ACTH–Cortisol ultradian/circadian 4th-order Runge-Kutta
 * differential-equation solver with Goodwin–Walker Hill feedback, Pruessner CAR
 * AUCg/AUCi trapezoidal integrator, and logarithmic physiological steroid-taper architect.
 *
 * Model (posterior pituitary-adrenal axis, Goodwin-Walker oscillator style):
 *   dCRH/dt  = (k_basal + L_SCN(t) + S_acute(t)) / (1 + (CORT/Ki_GR)^nH) − γ1·CRH
 *   dACTH/dt = k2·CRH / (1 + (CORT/Ki_MR)^mH) − γ2·ACTH
 *   dCORT/dt = k3·ACTH(t − τ_adrenal) − γ3·CORT
 */

/** Default healthy-ish HPA parameters (nmol/L & arbitrary secretory units). */
export const HPA_DEFAULTS = Object.freeze({
  kBasal: 0.10,      // basal CRH drive (circadian dominates in health)
  k2: 1.15,          // CRH → ACTH gain
  k3: 12.5,          // ACTH → Cortisol gain (nmol/L per unit ACTH; C_ss = k3·A/γ3 ≈ 278·A)
  gamma1: 0.32,      // CRH clearance (1/min)
  gamma2: 0.26,      // ACTH clearance
  gamma3: 0.058,     // cortisol clearance (~12 min half-life ultradian component)
  KiGR: 390,         // GR feedback half-saturation nmol/L
  KiMR: 250,         // MR feedback half-saturation nmol/L
  nH: 1.5,           // GR Hill coefficient
  mH: 1.15,          // MR Hill coefficient
  tauAdrenal: 8,     // ACTH→CORT delay (min)
  ultradianPeriod: 95, // minutes (75–110 min pulses)
  ultradianAmp: 0.40,
  circadianAmp: 1.45, // SCN drive amplitude (deep day/night swing)
  circadianPhase: 0,  // hours offset; 0 → nadir ~00:00, peak ~06:00–08:00 wake CAR
  dtMin: 0.5,         // integration step (min)
});

export const HPA_PRESETS = Object.freeze([
  {
    id: 'healthy',
    label: 'Healthy Dynamic Diurnal Rhythm + Robust CAR',
    icon: '🌅',
    overrides: { ultradianAmp: 0.40, circadianAmp: 1.45, kBasal: 0.10, gamma3: 0.058, KiGR: 390, nH: 1.5, KiMR: 250, mH: 1.15, circadianPhase: 0 },
  },
  {
    id: 'stress',
    label: 'Acute Hyper-Responsive Stress / Melancholic Hypercortisolemia',
    icon: '⚡',
    overrides: { ultradianAmp: 0.7, circadianAmp: 1.15, kBasal: 1.05, gamma3: 0.03, KiGR: 320, nH: 3.2, circadianPhase: -1 },
  },
  {
    id: 'burnout',
    label: 'Burnout / Blunted CAR & Flattened Diurnal Slope',
    icon: '🌫️',
    overrides: { ultradianAmp: 0.15, circadianAmp: 0.28, kBasal: 0.34, gamma3: 0.06, KiGR: 120, nH: 1.6, circadianPhase: 2 },
  },
  {
    id: 'shift',
    label: 'Night-Shift / Jet-Lag SCN Phase Inversion',
    icon: '🌙',
    overrides: { ultradianAmp: 0.36, circadianAmp: 0.8, kBasal: 0.5, gamma3: 0.05, KiGR: 190, nH: 2.2, circadianPhase: 12 },
  },
  {
    id: 'cushing',
    label: "Cushing's Syndrome Loss of Midnight Nadir",
    icon: '📈',
    overrides: { ultradianAmp: 0.22, circadianAmp: 0.18, kBasal: 1.6, gamma3: 0.02, KiGR: 600, nH: 4.0, circadianPhase: 0 },
  },
]);

/**
 * SCN photic circadian drive L_SCN(t) — cosine anchored so peak drive occurs
 * shortly after habitual wake (06:00 local) with phase parameter shift.
 * timeHours ∈ [0, 24).
 */
export function scnDrive(timeHours, { circadianAmp = 0.85, circadianPhase = 0 } = {}) {
  const phase = (((timeHours - circadianPhase) % 24) + 24) % 24;
  // Peak at 07:00, trough at 00:00 (cosine max at 7h)
  const angle = (2 * Math.PI * (phase - 7)) / 24;
  return circadianAmp * (0.5 + 0.5 * Math.cos(angle));
}

/** Ultradian secretory pulse train (smooth rectified sinusoid → pulses every ~95 min). */
export function ultradianPulse(timeMin, { ultradianPeriod = 95, ultradianAmp = 0.42 } = {}) {
  const ph = ((timeMin % ultradianPeriod) + ultradianPeriod) % ultradianPeriod;
  const x = (ph / ultradianPeriod) * 2 * Math.PI;
  // Raised cosine pulse (sharp secretory burst, exponential-ish decay)
  const pulse = Math.pow(Math.max(0, Math.sin(x)), 3);
  return ultradianAmp * pulse;
}

/**
 * 4th-order Runge-Kutta integration of the coupled 3-ODE HPA system.
 * @param {object} params — HPA_DEFAULTS overrides
 * @param {number} hours — simulation length (default 24)
 * @returns {{ tHours: Float64Array, crh: Float64Array, acth: Float64Array, cort: Float64Array, meta: object }}
 */
export function solveHpaRk4(params = {}, hours = 24, { warmupHours = 24 } = {}) {
  const p = { ...HPA_DEFAULTS, ...params };
  const dt = p.dtMin;
  const warmupMin = Math.max(0, warmupHours) * 60;
  const totalMin = warmupMin + hours * 60;
  const steps = Math.floor(totalMin / dt);
  const stride = Math.max(1, Math.floor(1 / dt)); // store every minute

  // Output array covers exactly the recorded post-warm-up samples.
  const warmupStepsForCount = Math.floor(warmupMin / dt);
  const nOut = Math.floor(steps / stride) - Math.floor(warmupStepsForCount / stride);
  const tHours = new Float64Array(nOut);
  const crh = new Float64Array(nOut);
  const acth = new Float64Array(nOut);
  const cort = new Float64Array(nOut);

  // History ring buffer for delayed ACTH (τ_adrenal)
  const delaySteps = Math.max(1, Math.round(p.tauAdrenal / dt));
  const acthHistory = new Float64Array(delaySteps + 1);
  let histIdx = 0;

  let C = 0.9;   // CRH
  let A = 0.55;  // ACTH
  let K = 140;   // Cortisol nmol/L

  const deriv = (tMin, c, a, k) => {
    const tHoursAbs = (tMin / 60) % 24;
    const L = scnDrive(tHoursAbs, p);
    const S = ultradianPulse(tMin, p);
    const grFeedback = 1 + Math.pow(Math.max(k, 1e-6) / p.KiGR, p.nH);
    const mrFeedback = 1 + Math.pow(Math.max(k, 1e-6) / p.KiMR, p.mH);
    const dc = (p.kBasal + L + S) / grFeedback - p.gamma1 * c;
    const da = (p.k2 * c) / mrFeedback - p.gamma2 * a;
    // delayed ACTH from history
    const histPos = ((histIdx - delaySteps) % (delaySteps + 1) + delaySteps + 1) % (delaySteps + 1);
    const aDelayed = a * 0.35 + acthHistory[histPos] * 0.65;
    const dk = p.k3 * aDelayed - p.gamma3 * k;
    return [dc, da, dk];
  };

  let out = -1;
  const warmupSteps = Math.floor(warmupMin / dt);
  acthHistory[histIdx] = A;

  for (let s = 1; s <= steps; s++) {
    const tMin = (s - 1) * dt;

    const [k1c, k1a, k1k] = deriv(tMin, C, A, K);
    const [k2c, k2a, k2k] = deriv(tMin + dt / 2, C + (dt / 2) * k1c, A + (dt / 2) * k1a, K + (dt / 2) * k1k);
    const [k3c, k3a, k3k] = deriv(tMin + dt / 2, C + (dt / 2) * k2c, A + (dt / 2) * k2a, K + (dt / 2) * k2k);
    const [k4c, k4a, k4k] = deriv(tMin + dt, C + dt * k3c, A + dt * k3a, K + dt * k3k);

    C = Math.max(0.01, C + (dt / 6) * (k1c + 2 * k2c + 2 * k3c + k4c));
    A = Math.max(0.01, A + (dt / 6) * (k1a + 2 * k2a + 2 * k3a + k4a));
    K = Math.max(1, K + (dt / 6) * (k1k + 2 * k2k + 2 * k3k + k4k));

    histIdx = (histIdx + 1) % (delaySteps + 1);
    acthHistory[histIdx] = A;

    // Record only after the warm-up washout so metrics reflect the limit cycle,
    // not the initial-condition transient.
    if (s > warmupSteps && s % stride === 0) {
      out++;
      if (out < nOut) {
        tHours[out] = (s * dt) / 60 - warmupHours;
        crh[out] = C;
        acth[out] = A;
        cort[out] = K;
      }
    }
  }


  // Diurnal metrics on cortisol curve
  const cortArr = Array.from(cort);
  const tArr = Array.from(tHours);
  const peak = Math.max(...cortArr);
  const trough = Math.min(...cortArr);
  const peakIdx = cortArr.indexOf(peak);
  const troughIdx = cortArr.indexOf(trough);
  const mean = cortArr.reduce((a, b) => a + b, 0) / cortArr.length;

  // Diurnal slope: log-linear fit between wake (06:00) and bedtime (23:00)
  const wakeIdx = nearestIndex(tArr, 6);
  const bedIdx = nearestIndex(tArr, 23);
  const dcs = (Math.log(Math.max(cortArr[bedIdx], 1)) - Math.log(Math.max(cortArr[wakeIdx], 1))) /
    (tArr[bedIdx] - tArr[wakeIdx]); // log nmol/L per hour (t in hours)

  // Evening/night nadir check (Cushing's: loss of midnight nadir).
  // Use a 3-hour centered moving-average circadian envelope so ultradian pulses
  // don't mask the underlying rhythm, then take the envelope minimum over the
  // SCN trough window 21:00–24:00 relative to the envelope peak.
  const halfWin = 90; // ±90 samples at 1 sample/min = ±1.5 h
  const env = new Array(cortArr.length).fill(0);
  for (let i = 0; i < cortArr.length; i++) {
    let sum = 0;
    let cnt = 0;
    for (let j = Math.max(0, i - halfWin); j <= Math.min(cortArr.length - 1, i + halfWin); j++) {
      sum += cortArr[j];
      cnt++;
    }
    env[i] = cnt > 0 ? sum / cnt : cortArr[i];
  }
  let envMax = 0;
  let envNight = Infinity;
  for (let i = 0; i < tArr.length; i++) {
    if (env[i] > envMax) envMax = env[i];
    if (tArr[i] >= 21 && tArr[i] <= 24) envNight = Math.min(envNight, env[i]);
  }
  if (!Number.isFinite(envNight)) envNight = env[env.length - 1] ?? trough;
  const midnightRatio = envNight / Math.max(envMax, 1e-9);
  const hasMidnightNadir = midnightRatio < 0.5;

  // Ultradian pulse count: local maxima above midline
  let pulseCount = 0;
  for (let i = 2; i < cortArr.length - 2; i++) {
    if (cortArr[i] > cortArr[i - 1] && cortArr[i] >= cortArr[i + 1] && cortArr[i] > mean) pulseCount++;
  }

  return {
    tHours, crh, acth, cort,
    meta: {
      peak, trough, peakHour: tArr[peakIdx], troughHour: tArr[troughIdx], mean,
      dcsPerHour: dcs,
      midnightRatio,
      hasMidnightNadir,
      pulseCount,
      amPmRatio: cortArr[nearestIndex(tArr, 8)] / Math.max(cortArr[nearestIndex(tArr, 22)], 1),
      params: p,
    },
  };
}

function nearestIndex(arr, value) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < arr.length; i++) {
    const d = Math.abs(arr[i] - value);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/* ────────────────────────────────────────────────────────────────────────────
 * PRUESSNER CORTISOL AWAKENING RESPONSE (CAR) — AUCg / AUCi
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Trapezoidal AUC with respect to ground (AUC_G) and increase (AUC_I).
 * Points: [{ tMin, value, label }] sorted by time.
 * AUC_G = Σ (C_j + C_{j+1})/2 · Δt_j
 * AUC_I = AUC_G − C_1 · Σ Δt_j
 * Units: nmol/L · min (or µg/dL · min depending on input)
 */
export function computeCarAuc(points) {
  const pts = [...points].sort((a, b) => a.tMin - b.tMin).filter((p) => Number.isFinite(p.value));
  if (pts.length < 2) return { aucG: 0, aucI: 0, surgePct: 0, slope: 0, points: pts, valid: false };

  let aucG = 0;
  let totalDt = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const dt = pts[i + 1].tMin - pts[i].tMin;
    aucG += ((pts[i].value + pts[i + 1].value) / 2) * dt;
    totalDt += dt;
  }
  const aucI = aucG - pts[0].value * totalDt;

  // Awakening surge: % change from T0 to +30 min (or first post-wake peak)
  const c0 = pts[0].value;
  const postWake = pts.filter((p) => p.tMin > 0 && p.tMin <= 60);
  const cMaxPost = postWake.length ? Math.max(...postWake.map((p) => p.value)) : c0;
  const surgePct = c0 > 0 ? ((cMaxPost - c0) / c0) * 100 : 0;

  // Diurnal slope from wake to last point (log-linear)
  const last = pts[pts.length - 1];
  const slope = last.tMin > pts[0].tMin
    ? (Math.log(Math.max(last.value, 1e-6)) - Math.log(Math.max(c0, 1e-6))) / (last.tMin - pts[0].tMin) * 60
    : 0;

  // Classification
  let carStatus = 'Normal CAR';
  if (surgePct < 20) carStatus = 'Blunted CAR (< +20%)';
  else if (surgePct > 150) carStatus = 'Exaggerated CAR (> +150%)';
  else if (surgePct >= 50 && surgePct <= 120) carStatus = 'Robust Normal CAR (+50% to +120%)';

  let slopeStatus = 'Normal Diurnal Slope';
  if (slope > -0.01) slopeStatus = 'Flattened Diurnal Slope (burnout pattern)';
  else if (slope < -0.08) slopeStatus = 'Steep Normal Slope';

  return {
    aucG, aucI, surgePct, slope,
    carStatus, slopeStatus,
    points: pts,
    valid: true,
    unit: pts[0].unit ?? 'nmol/L·min',
  };
}

export const CAR_PRESETS = Object.freeze([
  {
    id: 'robust',
    label: 'Robust CAR (Wake 12 → +30min 21 → +45 19 → +60 16 → 16:00 8 → 23:00 4)',
    icon: '🌅',
    points: [
      { tMin: 0, value: 12, label: 'Wake T0' },
      { tMin: 30, value: 21, label: '+30 min' },
      { tMin: 45, value: 19, label: '+45 min' },
      { tMin: 60, value: 16, label: '+60 min' },
      { tMin: 600, value: 8, label: 'Afternoon 16:00' },
      { tMin: 1020, value: 4, label: 'Bedtime 23:00' },
    ],
  },
  {
    id: 'blunted',
    label: 'Burnout Blunted CAR (Wake 11 → +30 12.5 → flat)',
    icon: '🌫️',
    points: [
      { tMin: 0, value: 11, label: 'Wake T0' },
      { tMin: 30, value: 12.5, label: '+30 min' },
      { tMin: 45, value: 12.2, label: '+45 min' },
      { tMin: 60, value: 11.8, label: '+60 min' },
      { tMin: 600, value: 9.5, label: 'Afternoon 16:00' },
      { tMin: 1020, value: 7.5, label: 'Bedtime 23:00' },
    ],
  },
  {
    id: 'flat',
    label: 'Flattened Slope / High Evening (Cushing Screen)',
    icon: '📈',
    points: [
      { tMin: 0, value: 18, label: 'Wake T0' },
      { tMin: 30, value: 22, label: '+30 min' },
      { tMin: 45, value: 21.5, label: '+45 min' },
      { tMin: 60, value: 21, label: '+60 min' },
      { tMin: 600, value: 19, label: 'Afternoon 16:00' },
      { tMin: 1020, value: 17, label: 'Bedtime 23:00' },
    ],
  },
  {
    id: 'exaggerated',
    label: 'Hyper-Responsive Exaggerated CAR',
    icon: '⚡',
    points: [
      { tMin: 0, value: 9, label: 'Wake T0' },
      { tMin: 30, value: 24, label: '+30 min' },
      { tMin: 45, value: 23, label: '+45 min' },
      { tMin: 60, value: 20, label: '+60 min' },
      { tMin: 600, value: 11, label: 'Afternoon 16:00' },
      { tMin: 1020, value: 6, label: 'Bedtime 23:00' },
    ],
  },
]);

/* ────────────────────────────────────────────────────────────────────────────
 * CORTICOSTEROID POTENCY EQUIVALENCE & PHYSIOLOGICAL TAPER ARCHITECT
 * ──────────────────────────────────────────────────────────────────────────── */

export const CORTICOSTEROIDS = Object.freeze([
  { id: 'hydrocortisone', label: 'Hydrocortisone', refMg: 20, glucocorticoid: 1.0, mineralocorticoid: 1.0, halfLifeH: 8, icon: '💊' },
  { id: 'cortisone', label: 'Cortisone Acetate', refMg: 25, glucocorticoid: 0.8, mineralocorticoid: 0.8, halfLifeH: 8, icon: '💊' },
  { id: 'prednisone', label: 'Prednisone', refMg: 5, glucocorticoid: 4.0, mineralocorticoid: 0.8, halfLifeH: 12, icon: '🔴' },
  { id: 'prednisolone', label: 'Prednisolone', refMg: 5, glucocorticoid: 4.0, mineralocorticoid: 0.8, halfLifeH: 12, icon: '🔴' },
  { id: 'methylpred', label: 'Methylprednisolone', refMg: 4, glucocorticoid: 5.0, mineralocorticoid: 0.5, halfLifeH: 12, icon: '🟠' },
  { id: 'triamcinolone', label: 'Triamcinolone', refMg: 4, glucocorticoid: 5.0, mineralocorticoid: 0, halfLifeH: 12, icon: '🟡' },
  { id: 'dexamethasone', label: 'Dexamethasone', refMg: 0.75, glucocorticoid: 26.7, mineralocorticoid: 0, halfLifeH: 36, icon: '🔵' },
]);

/**
 * Convert a dose of any steroid to mg hydrocortisone-equivalent (HCE).
 * HCE = dose · (hydrocortisoneRefMg / drugRefMg) · relative potency scaling.
 * Standard equivalence: prednisone 5 mg ≈ hydrocortisone 20 mg (4×), etc.
 */
export function toHydrocortisoneEquivalent(doseMg, steroidId) {
  const s = CORTICOSTEROIDS.find((x) => x.id === steroidId) ?? CORTICOSTEROIDS[2];
  // potency ratio: how many mg HC equals 1 mg of this drug
  const ratio = s.glucocorticoid; // 1 mg pred = 4 mg HC etc. when ref doses align
  // Using ref-dose method: equivalent HC = dose * (HC_ref / drug_ref) * (drug GC / HC GC scaled)
  const hcPerMg = 20 / s.refMg;
  return doseMg * hcPerMg;
}

/**
 * Physiological HPA-recovery taper architect.
 * Rapid step-down above 7.5 mg/d HCE; slow logarithmic decrement below 5 mg/d
 * (1 mg every 1–2 weeks) while endogenous ACTH & zona fasciculata recover.
 */
export function generateTaperSchedule({
  steroidId = 'prednisone',
  startDoseMg = 20,
  weeks = 16,
  currentWeek = 0,
} = {}) {
  const steroid = CORTICOSTEROIDS.find((s) => s.id === steroidId) ?? CORTICOSTEROIDS[2];
  const startHce = toHydrocortisoneEquivalent(startDoseMg, steroidId);
  const schedule = [];
  let doseMg = startDoseMg;
  let hce = startHce;

  for (let w = 0; w <= weeks; w++) {
    const phase =
      hce > 7.5 ? 'RAPID_STEP_DOWN' : hce >= 5 ? 'TRANSITION' : hce > 0.5 ? 'SLOW_LOG_TAPER' : 'COMPLETE';

    let decrement = 0;
    if (phase === 'RAPID_STEP_DOWN') {
      // Drop ~20–25% of current dose per week above physiological threshold
      decrement = Math.max(doseMg * 0.22, steroid.id === 'dexamethasone' ? 0.15 : 0.5);
    } else if (phase === 'TRANSITION') {
      decrement = steroid.id === 'dexamethasone' ? 0.1 : 1;
    } else if (phase === 'SLOW_LOG_TAPER') {
      // 1 mg (or 0.1 dex) every 1–2 weeks — logarithmic: decrement shrinks as dose falls
      decrement = Math.max(0.25, doseMg * 0.18);
      if (w % 2 === 1 && w > weeks * 0.5) decrement = 0; // hold alternate weeks (1–2 wk intervals)
    }

    const nextDose = Math.max(0, doseMg - decrement);
    const nextHce = toHydrocortisoneEquivalent(nextDose, steroidId);

    schedule.push({
      week: w,
      calendarLabel: `Week ${w}`,
      doseMg: round2(doseMg),
      hceMgPerDay: round2(hce),
      phase,
      decrement: round2(decrement),
      endogenousSuppression: hce > 7.5 ? 'SUPPRESSED' : hce >= 5 ? 'PARTIAL' : hce > 0.5 ? 'RECOVERING' : 'RECOVERED',
      bridgeNote:
        phase === 'SLOW_LOG_TAPER' && hce <= 5 && hce > 0.5
          ? 'Consider morning hydrocortisone 5–10 mg bridge + ACTH stim check q4wk'
          : phase === 'RAPID_STEP_DOWN'
            ? 'High-dose: adrenal axis fully suppressed — watch for withdrawal symptoms'
            : phase === 'COMPLETE'
              ? 'Physiological replacement complete — verify morning cortisol ≥ 500 nmol/L'
              : '',
      active: w === currentWeek,
    });

    doseMg = nextDose;
    hce = nextHce;
    if (doseMg <= 0) break;
  }

  return { steroid, startDoseMg, startHceMg: round2(startHce), schedule };
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

/**
 * Simulate a patient on a specific glucocorticoid over time (for overlay on RK4 curve):
 * exogenous cortisol equivalent added to endogenous production with HPA suppression factor.
 */
export function exogenousCortisolOverlay({ schedule, tHours }) {
  // schedule: weekly doses → interpolate HCE over time, suppress endogenous k_basal
  if (!schedule.length) return { exoCort: 0, suppression: 1 };
  const totalWeeks = schedule[schedule.length - 1].week;
  const weekFrac = Math.min(tHours / (24 * 7), totalWeeks);
  const idx = Math.min(Math.floor(weekFrac), schedule.length - 1);
  const hce = schedule[idx].hceMgPerDay;
  // Convert HCE mg → nmol/L contribution (~mg/dL × 27.6 ≈ nmol/L; 1 mg HC ≈ 276 nmol/L AUC-ish)
  const exoCort = hce * 45;
  const suppression = Math.min(1, hce / 12); // proportional GR/MR occupancy
  return { exoCort, suppression };
}

export default {
  HPA_DEFAULTS,
  HPA_PRESETS,
  solveHpaRk4,
  scnDrive,
  ultradianPulse,
  computeCarAuc,
  CAR_PRESETS,
  CORTICOSTEROIDS,
  toHydrocortisoneEquivalent,
  generateTaperSchedule,
  exogenousCortisolOverlay,
};
