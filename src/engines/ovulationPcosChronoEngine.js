/**
 * ovulationPcosChronoEngine.js
 * Pure ES2024 — 1D Kalman-smoothed biphasic Basal Body Temperature (BBT) luteal shift
 * detector with Sensiplan 3-over-6 coverline rule, WebGL2 lateral-flow LH strip
 * T/C densitometer math (Kubelka-Munk / Hill), Vermeulen mass-action free testosterone,
 * FAI, LH:FSH, HOMA-IR / QUICKI and Rotterdam PCOS criteria evaluator.
 */

/* ────────────────────────────────────────────────────────────────────────────
 * 1D KALMAN FILTER FOR BBT + CIRCADIAN WAKE-TIME DRIFT COMPENSATION
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * One-dimensional Kalman filter/RTS-style smoother for noisy BBT series.
 * State: temperature (°C). Process noise q, measurement noise r.
 * @param {number[]} z — measurements
 * @param {object} opts — { q, r, x0, p0 }
 * @returns {{ x: number[], p: number[], xSmooth: number[] }}
 */
export function kalmanSmooth(z, { q = 0.0004, r = 0.0009, x0 = null, p0 = 0.02 } = {}) {
  const n = z.length;
  if (n === 0) return { x: [], p: [], xSmooth: [] };
  const x = new Array(n);
  const p = new Array(n);
  const xPred = new Array(n);
  const pPred = new Array(n);

  // Forward pass
  let xk = x0 ?? z[0];
  let pk = p0;
  for (let i = 0; i < n; i++) {
    // Predict
    const xp = xk; // random walk (constant state model)
    const pp = pk + q;
    // Update
    const y = z[i] - xp;
    const s = pp + r;
    const k = pp / s;
    xk = xp + k * y;
    pk = (1 - k) * pp;
    xPred[i] = xp;
    pPred[i] = pp;
    x[i] = xk;
    p[i] = pk;
  }

  // Rauch–Tung–Striebel backward smoother
  const xSmooth = new Array(n);
  xSmooth[n - 1] = x[n - 1];
  for (let i = n - 2; i >= 0; i--) {
    const c = p[i] / (pPred[i + 1] || 1e-12);
    xSmooth[i] = x[i] + c * (xSmooth[i + 1] - xPred[i + 1]);
  }
  return { x, p, xSmooth };
}

/**
 * Wake-time circadian drift compensation: ΔT_wake = −0.10 °C × Δt (hours from baseline wake).
 * Adjusts each reading toward the canonical 06:00 baseline.
 */
export function compensateWakeDrift(tempC, wakeHour, baselineWakeHour = 6) {
  const dt = wakeHour - baselineWakeHour;
  return tempC - -0.1 * dt * -1; // ΔT = −0.10 × Δt → corrected = T − ΔT
}

/**
 * Build a synthetic 21–45 day cycle with follicular phase, estrogen dip,
 * ovulation and luteal progesterone shift (+0.20–0.45 °C).
 */
export function generateBbtCycle({
  cycleDays = 28,
  ovulationDay = 14,
  follicularMean = 36.45,
  lutealShift = 0.32,
  noiseMg = 0.04, // °C noise
  seed = 21,
} = {}) {
  // simple LCG
  let s = seed;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const days = [];
  for (let d = 1; d <= cycleDays; d++) {
    let base = follicularMean;
    if (d >= ovulationDay) {
      // ramp into luteal plateau over 2 days
      const ramp = Math.min(1, (d - ovulationDay + 1) / 2);
      base = follicularMean + lutealShift * ramp;
    }
    // Pre-ovulatory estrogen dip (day ovulationDay-1 → −0.08 °C)
    if (d === ovulationDay - 1) base -= 0.08;
    // mild upward drift across cycle
    base += 0.004 * d;
    const noise = (rnd() - 0.5) * 2 * noiseMg;
    const wakeHour = 6 + (rnd() - 0.5) * 2.4; // variable wake times
    const raw = base + noise;
    const corrected = compensateWakeDrift(raw, wakeHour);
    days.push({
      day: d,
      rawTemp: round3(raw),
      wakeHour: round2(wakeHour),
      correctedTemp: round3(corrected),
      timestamp: `Day ${d}`,
    });
  }
  return days;
}

/**
 * Detect biphasic shift: coverline = highest of 6 preceding follicular temps + 0.05 °C.
 * Verifies sustained ≥3 days above coverline → ovulation day, luteal length, LPD flag.
 */
export function detectLutealShift(days, { kalmanOn = true } = {}) {
  const raw = days.map((d) => d.correctedTemp);
  const smoothed = kalmanOn ? kalmanSmooth(raw).xSmooth : raw;
  const n = smoothed.length;

  // Find candidate ovulation: earliest day where 3 consecutive smoothed temps exceed coverline
  let ovulationDay = null;
  let coverline = null;
  let coverlineIdx = -1;

  for (let i = 6; i < n - 2; i++) {
    // coverline from 6 preceding follicular values
    const preceding = smoothed.slice(Math.max(0, i - 6), i);
    const maxPre = Math.max(...preceding);
    const cl = maxPre + 0.05;
    if (
      smoothed[i] > cl &&
      smoothed[i + 1] > cl &&
      smoothed[i + 2] > cl &&
      smoothed[i] >= smoothed[i - 1] - 0.05 // shift, not noise spike
    ) {
      // ensure luteal plateau persists (≥3 of next 5 above)
      let above = 0;
      for (let k = i; k < Math.min(n, i + 5); k++) if (smoothed[k] > cl) above++;
      if (above >= 3) {
        ovulationDay = i + 1; // 1-based day
        coverline = cl;
        coverlineIdx = i;
        break;
      }
    }
  }

  if (ovulationDay === null) {
    return {
      detected: false,
      ovulationDay: null,
      coverline: null,
      lutealPhaseLength: 0,
      lutealShiftMean: 0,
      lpDefect: false,
      estrogenDipDay: null,
      series: smoothed,
      kalmanSeries: smoothed,
      rawSeries: raw,
      message: 'No sustained biphasic shift detected — may be anovulatory cycle or insufficient data.',
    };
  }

  // Luteal phase length = days from ovulation to cycle end (or temp drop)
  let lpl = n - ovulationDay + 1;
  // trim if temp falls back below coverline at the end
  for (let i = n - 1; i >= ovulationDay - 1; i--) {
    if (smoothed[i] > coverline) {
      lpl = i - (ovulationDay - 1) + 1;
      break;
    }
  }

  // Mean luteal shift vs follicular baseline (first 6 days)
  const folMean = smoothed.slice(0, 6).reduce((a, b) => a + b, 0) / Math.min(6, n);
  const lutSlice = smoothed.slice(ovulationDay - 1);
  const lutMean = lutSlice.reduce((a, b) => a + b, 0) / lutSlice.length;
  const shift = lutMean - folMean;

  // Estrogen dip: minimum in 3 days before ovulation
  let dipIdx = -1;
  let dipVal = Infinity;
  for (let i = Math.max(0, ovulationDay - 4); i < ovulationDay - 1; i++) {
    if (smoothed[i] < dipVal) {
      dipVal = smoothed[i];
      dipIdx = i;
    }
  }

  return {
    detected: true,
    ovulationDay,
    coverline: round3(coverline),
    coverlineIdx,
    lutealPhaseLength: lpl,
    lutealShiftMean: round3(shift),
    lpDefect: lpl < 10,
    estrogenDipDay: dipIdx >= 0 ? dipIdx + 1 : null,
    series: smoothed,
    kalmanSeries: smoothed,
    rawSeries: raw,
    message: lpl < 10
      ? `Luteal Phase Defect: ${lpl} days (< 10) — consider progesterone support / luteal testing.`
      : `Ovulation estimated Day ${ovulationDay}; luteal phase ${lpl} days; mean shift +${round3(shift)} °C.`,
  };
}

function round2(v) { return Math.round(v * 100) / 100; }
function round3(v) { return Math.round(v * 1000) / 1000; }

/* ────────────────────────────────────────────────────────────────────────────
 * LATERAL-FLOW LH STRIP DENSITOMETRY — T/C RATIO → mIU/mL (Hill)
 * ──────────────────────────────────────────────────────────────────────────── */

export const LH_STRIP_PRESETS = Object.freeze([
  { id: 'baseline', label: 'Early Follicular Baseline', tc: 0.18, lh: 4.5, icon: '🔵' },
  { id: 'fertile', label: 'Approaching Fertile Window', tc: 0.58, lh: 16, icon: '🟡' },
  { id: 'peak', label: 'Peak Pre-Ovulatory LH Surge', tc: 1.42, lh: 52, icon: '🔴' },
  { id: 'pcos', label: 'PCOS Tonic Elevated Baseline (LH:FSH > 2.5)', tc: 0.65, lh: 18, icon: '🟠' },
]);

/**
 * Hill sigmoid T/C → mIU/mL: [LH] = Vmax · (T/C)^1.35 / (K0.5^1.35 + (T/C)^1.35)
 * Calibrated: T/C 0.18→4.5, 0.58→~20, 1.42→52 ⇒ Vmax ≈ 168.6, K0.5 ≈ 2.58 (h=1.35).
 */
export function tcToLh(tc, { vmax = 168.6, k05 = 2.58, hill = 1.35 } = {}) {
  const t = Math.max(0, tc);
  const tH = Math.pow(t, hill);
  return (vmax * tH) / (Math.pow(k05, hill) + tH);
}

/**
 * Invert: mIU/mL → expected T/C (for calibration overlays).
 */
export function lhToTc(lh, { vmax = 168.6, k05 = 2.58, hill = 1.35 } = {}) {
  if (lh <= 0 || lh >= vmax) return lh >= vmax ? 4 : 0;
  const ratio = lh / (vmax - lh);
  return Math.pow(ratio, 1 / hill) * k05;
}

/**
 * Compute T/C from line intensities: T/C = ln(I0/IT) / ln(I0/IC) (Kubelka-Munk style).
 */
export function densitometryRatio({ i0, it, ic }) {
  const lnT = Math.log(Math.max(i0, 1) / Math.max(it, 1));
  const lnC = Math.log(Math.max(i0, 1) / Math.max(ic, 1));
  const tc = lnC > 1e-6 ? lnT / lnC : 0;
  return { tc, lnT, lnC };
}

/**
 * Classify strip result.
 */
export function classifyLh(tc, lh) {
  if (lh >= 25 || tc >= 1.0) return { state: 'SURGE', message: 'LH surge detected — ovulation likely in 24–36 h!', color: 'coral', fertile: true };
  if (lh >= 10 || tc >= 0.5) return { state: 'RISING', message: 'Approaching fertile window — intercourse recommended.', color: 'amber', fertile: true };
  return { state: 'BASELINE', message: 'Baseline LH — outside fertile window.', color: 'teal', fertile: false };
}

/**
 * Simulate optical strip line profile arrays for the WebGL densitometer:
 * returns pixel-intensity columns across the membrane (background, test, control bands).
 */
export function simulateStripProfile({ tc, width = 256, seed = 3 } = {}) {
  let s = seed;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const profile = new Float32Array(width);
  const testCenter = Math.floor(width * 0.38);
  const controlCenter = Math.floor(width * 0.72);
  const sigma = width * 0.035;
  const controlDepth = 0.62;
  const testDepth = Math.min(0.95, controlDepth * tc);
  for (let x = 0; x < width; x++) {
    const bg = 0.96 - 0.03 * Math.sin((x / width) * Math.PI); // membrane background ~0.93–0.96
    const dT = Math.exp(-((x - testCenter) ** 2) / (2 * sigma * sigma)) * testDepth;
    const dC = Math.exp(-((x - controlCenter) ** 2) / (2 * sigma * sigma)) * controlDepth;
    const noise = (rnd() - 0.5) * 0.02;
    profile[x] = Math.max(0.02, bg - dT - dC + noise);
  }
  return profile;
}

/* ────────────────────────────────────────────────────────────────────────────
 * VERMEULEN MASS-ACTION FREE TESTOSTERONE / FAI / HOMA-IR / QUICKI
 * ──────────────────────────────────────────────────────────────────────────── */

export const VERMEULEN_CONSTANTS = Object.freeze({
  K_SHBG: 1.0e9,   // L/mol
  K_Alb: 3.6e4,    // L/mol
});

/**
 * Vermeulen quadratic: solve for free testosterone (nmol/L) from total T, SHBG, albumin.
 * nT = TT / MW_T (MW_T = 288.42 g/mol → nmol/L)
 * cT = TT(nmol/L) × 1e-9 (mol/L)
 * cS = SHBG(nmol/L) × 1e-9
 * cA = albumin(g/dL → mol/L: g/dL × 10 g/L / 66430 g/mol)
 * Quadratic in free T (mol/L):
 *   [K_S·(cA·K_A + 1) + K_A·cA·K_S·... ] — standard Vermeulen form:
 *   a·x² + b·x + c = 0 with
 *   a = K_S·K_A·(cS + cA) ... we implement the classic closed form below.
 */
export function vermeulenFreeTestosterone({ totalT_nmol, shbg_nmol, albumin_gdl = 4.0 }) {
  const cT = (totalT_nmol * 1e-9); // mol/L total
  const cS = (shbg_nmol * 1e-9);   // mol/L SHBG
  const cA = ((albumin_gdl * 10) / 66430); // mol/L albumin
  const K_S = VERMEULEN_CONSTANTS.K_SHBG;
  const K_A = VERMEULEN_CONSTANTS.K_Alb;

  // Vermeulen mass-action expansion (T = x + K_S·S·x/(1+K_S·x) + K_A·A·x):
  //   K_S(1+K_A·A)·x² + [(1+K_A·A) + K_S·S − K_S·T]·x − T = 0
  const kapA = 1 + K_A * cA;
  const a = K_S * kapA;
  const b = kapA + K_S * cS - K_S * cT;
  const c = -cT;

  const disc = Math.max(0, b * b - 4 * a * c);
  // Numerically stable positive root: x = 2T / (b + √disc) — avoids the
  // catastrophic cancellation of (−b + √disc) when 4ac ≪ b².
  const x = (2 * cT) / (b + Math.sqrt(disc));
  const freeT_nmol = x * 1e9;
  const bioavailable_nmol = freeT_nmol + cA * K_A * x * 1e9; // free + albumin-bound
  const freeFractionPct = totalT_nmol > 0 ? (freeT_nmol / totalT_nmol) * 100 : 0;
  return {
    freeT_nmol,
    freeT_pgml: freeT_nmol / 3.47, // pg/mL conversion for T
    bioavailable_nmol,
    freeFractionPct,
    freeT_pgdL: freeT_nmol * 28.84,
  };
}

/**
 * FAI = Total T (nmol/L) / SHBG (nmol/L) × 100
 */
export function computeFai({ totalT_nmol, shbg_nmol }) {
  if (shbg_nmol <= 0) return 0;
  return (totalT_nmol / shbg_nmol) * 100;
}

/**
 * HOMA-IR = insulin(µIU/mL) × glucose(mg/dL) / 405
 * QUICKI = 1 / (log10(IGF insulin) + log10(glucose))
 */
export function computeInsulinResistance({ insulin, glucoseMgdl }) {
  const homaIr = (insulin * glucoseMgdl) / 405;
  const quicki = 1 / (Math.log10(Math.max(insulin, 0.1)) + Math.log10(Math.max(glucoseMgdl, 1)));
  let status = 'Normal insulin sensitivity';
  if (homaIr >= 2.5) status = 'Insulin resistant (HOMA-IR ≥ 2.5) — high PCOS metabolic risk';
  else if (homaIr >= 2.0) status = 'Early insulin resistance';
  return { homaIr: round2(homaIr), quicki: round3(quicki), status };
}

/**
 * Rotterdam PCOS criteria evaluator: 2 of 3 required.
 * 1) Oligo-anovulation 2) Hyperandrogenism (clinical/biochemical) 3) Polycystic ovaries (≥12 follicles or AMH high)
 */
export function evaluateRotterdam({ oligoAnovulation, hyperandrogenism, pcoMorphology, amhNgml = null, lhFshRatio = null }) {
  const criteria = [
    { id: 'oligo', label: 'Oligo-/Anovulation', met: !!oligoAnovulation },
    { id: 'hyperand', label: 'Hyperandrogenism (clinical or biochemical)', met: !!hyperandrogenism },
    { id: 'pco', label: 'Polycystic Ovarian Morphology (US / AMH)', met: !!pcoMorphology },
  ];
  const metCount = criteria.filter((c) => c.met).length;
  const meets = metCount >= 2;
  // Exclude mimics note (thyroid, prolactin, NCAH) — advisory only
  return {
    criteria,
    metCount,
    meets,
    diagnosis: meets ? 'Rotterdam criteria MET (PCOS likely)' : 'Rotterdam criteria NOT met',
    exclusionReminder: 'Exclude TSH disorders, hyperprolactinemia, non-classic CAH before diagnosis.',
    lhFshRatio,
    amhNgml,
    amhHigh: amhNgml != null ? amhNgml > 4.5 : null,
    lhFshHigh: lhFshRatio != null ? lhFshRatio > 2.5 : null,
  };
}

/**
 * Complete PCOS metabolic+reproductive panel.
 */
export function evaluatePcosPanel(input) {
  const ft = vermeulenFreeTestosterone({
    totalT_nmol: input.totalT_nmol ?? 2.8,
    shbg_nmol: input.shbg_nmol ?? 45,
    albumin_gdl: input.albumin_gdl ?? 4.0,
  });
  const fai = computeFai({ totalT_nmol: input.totalT_nmol ?? 2.8, shbg_nmol: input.shbg_nmol ?? 45 });
  const insulin = computeInsulinResistance({
    insulin: input.insulin ?? 12,
    glucoseMgdl: input.glucoseMgdl ?? 92,
  });
  const rotterdam = evaluateRotterdam({
    oligoAnovulation: input.oligoAnovulation ?? false,
    hyperandrogenism: input.hyperandrogenism ?? (fai > 30 || (input.totalT_nmol ?? 2.8) > 3.5),
    pcoMorphology: input.pcoMorphology ?? ((input.amhNgml ?? 3) > 4.5),
    amhNgml: input.amhNgml ?? null,
    lhFshRatio: input.lhFshRatio ?? null,
  });
  const lhFsh = (input.lh ?? 12) / Math.max(input.fsh ?? 6, 0.1);

  let androgenStatus = 'Normal free androgen profile';
  if (fai > 35) androgenStatus = 'Elevated FAI — biochemical hyperandrogenism';
  else if (fai > 25) androgenStatus = 'Borderline elevated FAI';

  return {
    vermeulen: ft,
    fai: round2(fai),
    insulin,
    rotterdam,
    lhFshRatio: round2(lhFsh),
    androgenStatus,
    totalT_nmol: input.totalT_nmol ?? 2.8,
    shbg_nmol: input.shbg_nmol ?? 45,
  };
}

export const PCOS_PRESETS = Object.freeze([
  {
    id: 'healthy',
    label: 'Eugonadal Metabolic Baseline',
    icon: '✅',
    input: { totalT_nmol: 2.4, shbg_nmol: 55, albumin_gdl: 4.2, insulin: 8, glucoseMgdl: 88, lh: 7, fsh: 6.5, amhNgml: 3.2, oligoAnovulation: false, hyperandrogenism: false, pcoMorphology: false },
  },
  {
    id: 'pcos',
    label: 'Classic PCOS (High LH:FSH, Low SHBG, HOMA-IR ↑)',
    icon: '🧬',
    input: { totalT_nmol: 4.1, shbg_nmol: 22, albumin_gdl: 4.0, insulin: 18, glucoseMgdl: 102, lh: 16.5, fsh: 5.8, amhNgml: 7.8, oligoAnovulation: true, hyperandrogenism: true, pcoMorphology: true },
  },
  {
    id: 'lean',
    label: 'Lean PCOS (Normal Weight, High Androgens)',
    icon: '🌸',
    input: { totalT_nmol: 3.8, shbg_nmol: 30, albumin_gdl: 4.3, insulin: 11, glucoseMgdl: 90, lh: 14, fsh: 6.0, amhNgml: 6.5, oligoAnovulation: true, hyperandrogenism: true, pcoMorphology: true },
  },
  {
    id: 'insulin',
    label: 'Insulin-Resistant Prediabetes PCOS',
    icon: '🩸',
    input: { totalT_nmol: 3.5, shbg_nmol: 18, albumin_gdl: 4.1, insulin: 24, glucoseMgdl: 114, lh: 15, fsh: 5.5, amhNgml: 8.4, oligoAnovulation: true, hyperandrogenism: true, pcoMorphology: true },
  },
]);

export const BBT_PRESETS = Object.freeze([
  { id: 'normal', label: 'Normal Biphasic 28-day Cycle (Shift +0.32 °C)', icon: '🌡️', params: { cycleDays: 28, ovulationDay: 14, lutealShift: 0.32, seed: 21 } },
  { id: 'lpd', label: 'Luteal Phase Defect (9-day LP, Blunted Shift)', icon: '⚠️', params: { cycleDays: 22, ovulationDay: 14, lutealShift: 0.18, seed: 33 } },
  { id: 'pcos', label: 'PCOS Anovulatory / Biphasic-Irregular', icon: '🧬', params: { cycleDays: 41, ovulationDay: 30, lutealShift: 0.22, noiseMg: 0.07, seed: 44 } },
  { id: 'short', label: 'Short Luteal 26-day Cycle', icon: '📏', params: { cycleDays: 26, ovulationDay: 14, lutealShift: 0.28, seed: 55 } },
]);

export default {
  kalmanSmooth,
  compensateWakeDrift,
  generateBbtCycle,
  detectLutealShift,
  LH_STRIP_PRESETS,
  tcToLh,
  lhToTc,
  densitometryRatio,
  classifyLh,
  simulateStripProfile,
  VERMEULEN_CONSTANTS,
  vermeulenFreeTestosterone,
  computeFai,
  computeInsulinResistance,
  evaluateRotterdam,
  evaluatePcosPanel,
  PCOS_PRESETS,
  BBT_PRESETS,
};
