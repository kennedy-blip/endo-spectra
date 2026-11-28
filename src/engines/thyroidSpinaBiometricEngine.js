/**
 * thyroidSpinaBiometricEngine.js
 * Pure ES2024 — Dietrich Structural Parameters of Thyroid Homeostasis (SPINA-GT, SPINA-GD),
 * Jostel TSHI, TTSI, Welch 8–12 Hz thyrotoxic tremor PSD, vocal-fold myxedema acoustic
 * profiler, and levothyroxine gastric chelation / weight-based dosing shield.
 *
 * Reference constants (Dietrich et al., Eur Thyroid J 2016):
 *   α_T = 0.1 L^-1, β_T = 1.1e-6 s^-1, D_T = 2.75 mIU/L,
 *   K41 = 2.0e10 L/mol, K42 = 2.0e8 L/mol, [TBG] = 300 nmol/L, [TBPA] = 4.5 µmol/L
 *   α_31 = 0.026 L^-1, β_31 = 8.0e-6 s^-1, K_M1 = 500 nmol/L, K30 = 2.0e9 L/mol
 */

export const SPINA_CONSTANTS = Object.freeze({
  alphaT: 0.1,
  betaT: 1.1e-6,
  DT: 2.75,
  K41: 2.0e10,
  K42: 2.0e8,
  TBG_nmol: 300.0,
  TBPA_umol: 4.5,
  alpha31: 0.026,
  beta31: 8.0e-6,
  KM1: 500.0,
  K30: 2.0e9,
});

export const UNIT_CONVERSIONS = Object.freeze({
  FT4_NG_DL_TO_PMOL_L: 12.87,
  FT3_PG_ML_TO_PMOL_L: 1.536,
  RT3_NG_DL_TO_NMOL_L: 0.5147,
  TSH_MIU_L: 1,
});

export const NORMAL_RANGES = Object.freeze({
  spinaGT: { low: 1.41, high: 8.67, unit: 'pmol/s' },
  spinaGD: { low: 20, high: 40, unit: 'nmol/s' },
  tshi: { low: 1.3, high: 4.1 },
  ttsi: { low: 10, high: 24 },
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Convert Free T4 input to pmol/L.
 */
export function toFt4Pmol(value, unit) {
  if (unit === 'pmol/L') return value;
  return value * UNIT_CONVERSIONS.FT4_NG_DL_TO_PMOL_L;
}

/**
 * Convert Free T3 input to pmol/L.
 */
export function toFt3Pmol(value, unit) {
  if (unit === 'pmol/L') return value;
  return value * UNIT_CONVERSIONS.FT3_PG_ML_TO_PMOL_L;
}

/**
 * SPINA-GT: Thyroid secretory capacity.
 * ĜT = βT·(DT + [TSH])·(1 + K41·[TBG] + K42·[TBPA])·[FT4] / (αT·[TSH])
 * Inputs: TSH mIU/L, FT4 pmol/L, optional TBG nmol/L, TBPA µmol/L.
 * Output: pmol/s
 */
export function computeSpinaGT({ tsh, ft4Pmol, tbg = SPINA_CONSTANTS.TBG_nmol, tbpa = SPINA_CONSTANTS.TBPA_umol }) {
  const { alphaT, betaT, DT, K41, K42 } = SPINA_CONSTANTS;
  const tshSafe = Math.max(tsh, 1e-6);
  const bindingFactor = 1 + K41 * (tbg * 1e-9) + K42 * (tbpa * 1e-6);
  const gt = (betaT * (DT + tshSafe) * bindingFactor * ft4Pmol) / (alphaT * tshSafe);
  return gt;
}

/**
 * SPINA-GD: Sum activity of peripheral deiodinases.
 * ĜD = β31·(KM1 + [FT4])·(1 + K30·[TBG])·[FT3] / (α31·[FT4])
 * Output: nmol/s
 */
export function computeSpinaGD({ ft4Pmol, ft3Pmol, tbg = SPINA_CONSTANTS.TBG_nmol }) {
  const { alpha31, beta31, KM1, K30 } = SPINA_CONSTANTS;
  const ft4Safe = Math.max(ft4Pmol, 1e-6);
  const bindingFactor = 1 + K30 * (tbg * 1e-9);
  const gd = (beta31 * (KM1 + ft4Safe) * bindingFactor * ft3Pmol) / (alpha31 * ft4Safe);
  return gd;
}

/**
 * Jostel's TSH Index: TSHI = ln([TSH]) + 0.1345·[FT4 pmol/L]
 */
export function computeTSHI({ tsh, ft4Pmol }) {
  return Math.log(Math.max(tsh, 1e-6)) + 0.1345 * ft4Pmol;
}

/**
 * Thyroid Stimulating Hormone Resistance Index (TTSI) / SPINA-TSI-like:
 * TTSI = 100 · [TSH] / [FT4] × (reference scaling) — Jostel et al. formulation:
 * TTSI = ([TSH] / [FT4]) × 100 × (k) where reference uses normal midpoints.
 * We use the standard formulation: TTSI = 100 * TSH / FT4 * (FT4_ref / TSH_ref)
 * with FT4_ref = 18.8 pmol/L, TSH_ref = 2.5 mIU/L (lab midpoints).
 */
export function computeTTSI({ tsh, ft4Pmol }) {
  const FT4_REF = 18.8;
  const TSH_REF = 2.5;
  return 100 * (tsh / Math.max(ft4Pmol, 1e-6)) * (FT4_REF / TSH_REF);
}

/**
 * Full thyroid homeostasis panel — single entry point.
 */
export function evaluateThyroidPanel(input) {
  const tsh = clamp(input.tsh ?? 2.5, 0.001, 500);
  const ft4Pmol = toFt4Pmol(input.ft4 ?? 1.05, input.ft4Unit ?? 'ng/dL');
  const ft3Pmol = toFt3Pmol(input.ft3 ?? 3.0, input.ft3Unit ?? 'pg/mL');
  const rt3 = input.rt3 ?? 15; // ng/dL
  const tbg = input.tbg ?? SPINA_CONSTANTS.TBG_nmol;
  const tbpa = input.tbpa ?? SPINA_CONSTANTS.TBPA_umol;
  const tpoAb = input.tpoAb ?? 0;
  const tgAb = input.tgAb ?? 0;

  const spinaGT = computeSpinaGT({ tsh, ft4Pmol, tbg, tbpa });
  const spinaGD = computeSpinaGD({ ft4Pmol, ft3Pmol, tbg });
  const tshi = computeTSHI({ tsh, ft4Pmol });
  const ttsi = computeTTSI({ tsh, ft4Pmol });

  const gtStatus = classifyRange(spinaGT, NORMAL_RANGES.spinaGT);
  const gdStatus = classifyRange(spinaGD, NORMAL_RANGES.spinaGD);
  const tshiStatus = classifyRange(tshi, NORMAL_RANGES.tshi);
  const ttsiStatus = classifyRange(ttsi, NORMAL_RANGES.ttsi);

  // FT4:FT3 molar conversion ratio — peripheral conversion index
  const ft4Ft3Ratio = ft4Pmol / Math.max(ft3Pmol, 1e-6);

  // Reverse T3 / FT3 "euthyroid sick" block index
  const rT3BlockIndex = rt3 / Math.max(ft3Pmol / 1.536, 1e-6); // both ng/dL-ish scale

  // Immunologic activity
  const autoantibodyBurden =
    (tpoAb > 35 ? Math.min(tpoAb / 100, 3) : 0) + (tgAb > 40 ? Math.min(tgAb / 200, 2) : 0);

  const phenotype = classifyThyroidPhenotype({
    tsh, ft4Pmol, ft3Pmol, spinaGT, spinaGD, tshi, autoantibodyBurden, rT3BlockIndex,
  });

  return {
    inputs: { tsh, ft4Pmol, ft3Pmol, rt3, tbg, tbpa, tpoAb, tgAb },
    spinaGT,
    spinaGD,
    tshi,
    ttsi,
    ft4Ft3Ratio,
    rT3BlockIndex,
    autoantibodyBurden,
    statuses: { gtStatus, gdStatus, tshiStatus, ttsiStatus },
    phenotype,
    units: { spinaGT: 'pmol/s', spinaGD: 'nmol/s' },
  };
}

function classifyRange(value, range) {
  if (value < range.low) return 'LOW';
  if (value > range.high) return 'HIGH';
  return 'NORMAL';
}

function classifyThyroidPhenotype(p) {
  const { tsh, ft4Pmol, ft3Pmol, spinaGT, spinaGD, tshi, autoantibodyBurden, rT3BlockIndex } = p;
  if (tsh < 0.1 && (ft4Pmol > 22 || ft3Pmol > 6.5)) {
    return { name: "Graves' / Thyrotoxicosis", severity: 'severe', color: 'coral' };
  }
  if (tsh < 0.4 && ft4Pmol >= 12 && autoantibodyBurden > 0.5) {
    return { name: 'Subclinical Hyperthyroidism', severity: 'moderate', color: 'coral' };
  }
  if (tsh > 4.5 && ft4Pmol < 12 && autoantibodyBurden > 0.3) {
    return { name: "Hashimoto's Primary Hypothyroidism", severity: 'moderate', color: 'indigo' };
  }
  if (tsh > 4.5 && ft4Pmol >= 12) {
    return { name: 'Subclinical Hypothyroidism', severity: 'mild', color: 'indigo' };
  }
  if (tsh <= 0.4 && ft4Pmol < 12 && autoantibodyBurden < 0.3) {
    return { name: 'Central / Pituitary Hypothyroidism', severity: 'moderate', color: 'violet' };
  }
  if (rT3BlockIndex > 2.0 && spinaGD < 20) {
    return { name: 'Euthyroid Sick / Impaired DIO Conversion', severity: 'moderate', color: 'amber' };
  }
  if (spinaGT < 1.41) {
    return { name: 'Low Secretory Capacity (SPINA-GT)', severity: 'mild', color: 'indigo' };
  }
  return { name: 'Euthyroid Homeostasis', severity: 'normal', color: 'teal' };
}

/**
 * 5 One-Tap Clinical Thyroid Phenotype Presets.
 */
export const THYROID_PRESETS = Object.freeze([
  {
    id: 'euthyroid',
    label: 'Euthyroid Homeostasis Baseline',
    icon: '🦋',
    input: { tsh: 2.2, ft4: 1.05, ft4Unit: 'ng/dL', ft3: 3.1, ft3Unit: 'pg/mL', rt3: 14.5, tpoAb: 12, tgAb: 10 },
  },
  {
    id: 'hashimoto',
    label: "Hashimoto's Primary Hypothyroidism (Low SPINA-GT)",
    icon: '❄️',
    input: { tsh: 7.8, ft4: 0.82, ft4Unit: 'ng/dL', ft3: 2.4, ft3Unit: 'pg/mL', rt3: 18.2, tpoAb: 640, tgAb: 310 },
  },
  {
    id: 'conversion',
    label: 'Impaired DIO1/DIO2 / Euthyroid Sick (Low SPINA-GD)',
    icon: '🔄',
    input: { tsh: 2.4, ft4: 1.28, ft4Unit: 'ng/dL', ft3: 2.1, ft3Unit: 'pg/mL', rt3: 32.5, tpoAb: 15, tgAb: 12 },
  },
  {
    id: 'graves',
    label: "Graves' Hyperthyroidism / Thyrotoxicosis",
    icon: '🔥',
    input: { tsh: 0.02, ft4: 3.15, ft4Unit: 'ng/dL', ft3: 11.2, ft3Unit: 'pg/mL', rt3: 12.0, tpoAb: 85, tgAb: 140 },
  },
  {
    id: 'central',
    label: 'Central Pituitary Hypothyroidism (Low TSHI)',
    icon: '🧠',
    input: { tsh: 0.6, ft4: 0.68, ft4Unit: 'ng/dL', ft3: 2.3, ft3Unit: 'pg/mL', rt3: 16.0, tpoAb: 8, tgAb: 6 },
  },
]);

/* ────────────────────────────────────────────────────────────────────────────
 * THYROTOXIC 8–12 Hz FINE POSTURAL TREMOR — Welch PSD ANALYZER
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Generate a simulated 3-axis linear-accelerometer waveform of a thyrotoxic
 * fine postural tremor: 8–12 Hz sinusoidal + low-freq sway + white noise.
 */
export function generateTremorWaveform({
  seconds = 10,
  fs = 200,
  peakHz = 10.2,
  amplitudeMg = 85,
  noiseMg = 18,
  seed = 42,
} = {}) {
  const n = Math.floor(seconds * fs);
  const rng = mulberry32(seed);
  const ax = new Float32Array(n);
  const ay = new Float32Array(n);
  const az = new Float32Array(n);
  const phase = rng() * Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    // Slow postural sway (< 2 Hz) + dominant 8–12 Hz fine tremor + harmonics
    const sway = 22 * Math.sin(2 * Math.PI * 0.7 * t + phase);
    const tremor = amplitudeMg * Math.sin(2 * Math.PI * peakHz * t + phase);
    const tremor2 = 0.28 * amplitudeMg * Math.sin(2 * Math.PI * (peakHz * 2) * t + phase * 1.7);
    const nA = (rng() - 0.5) * 2 * noiseMg;
    const nB = (rng() - 0.5) * 2 * noiseMg;
    const nC = (rng() - 0.5) * 2 * noiseMg;
    ax[i] = tremor + tremor2 * 0.4 + nA;
    ay[i] = 0.75 * tremor * Math.sin(phase + 0.9) + sway * 0.5 + nB;
    az[i] = 9810 + 0.3 * tremor + nC; // gravity + small component
  }
  return { ax, ay, az, fs, seconds, n };
}

/**
 * Deterministic PRNG (mulberry32) for reproducible simulation.
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Welch's method PSD: Hann window, 50% overlap, periodogram averaging.
 * Returns { freqs: Float32Array, psd: Float32Array } in mG^2/Hz.
 */
export function welchPsd(signal, { fs = 200, nfft = 1024, overlap = 0.5 } = {}) {
  const N = signal.length;
  const step = Math.floor(nfft * (1 - overlap));
  const window = hannWindow(nfft);
  const nAvg = Math.max(1, Math.floor((N - nfft) / step) + 1);
  const half = nfft / 2;
  const psd = new Float64Array(half);
  const seg = new Float64Array(nfft);

  for (let s = 0; s < nAvg; s++) {
    const start = s * step;
    // Remove DC of segment
    let mean = 0;
    for (let i = 0; i < nfft; i++) mean += signal[start + i];
    mean /= nfft;
    for (let i = 0; i < nfft; i++) seg[i] = (signal[start + i] - mean) * window[i];
    // Naive DFT over half spectrum (nfft=1024 → 512 bins; acceptable for UI realtime)
    for (let k = 0; k < half; k++) {
      let re = 0;
      let im = 0;
      const w = (-2 * Math.PI * k) / nfft;
      for (let n = 0; n < nfft; n++) {
        const ang = w * n;
        re += seg[n] * Math.cos(ang);
        im += seg[n] * Math.sin(ang);
      }
      const power = (re * re + im * im) / (nfft * fs); // single-sided-ish normalization
      psd[k] += power;
    }
  }
  for (let k = 0; k < half; k++) psd[k] /= nAvg;

  const freqs = new Float32Array(half);
  for (let k = 0; k < half; k++) freqs[k] = (k * fs) / nfft;
  return { freqs, psd: Float32Array.from(psd) };
}

function hannWindow(n) {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  return w;
}

/**
 * Analyze 8–12.5 Hz beta-adrenergic tremor band from 3-axis IMU data.
 * Returns band RMS (mG), peak frequency (Hz), and full Welch PSD.
 */
export function analyzeTremorBand({ ax, ay, az, fs }) {
  // Mean-remove each axis (kills DC/gravity), then sum per-axis PSDs —
  // avoids full-wave rectification of a magnitude channel, which would
  // fold the 8–12 Hz tremor energy into DC and 2f harmonics.
  const n = ax.length;
  const meanRemove = (a) => {
    let m = 0;
    for (let i = 0; i < n; i++) m += a[i];
    m /= n;
    const o = new Float32Array(n);
    for (let i = 0; i < n; i++) o[i] = a[i] - m;
    return o;
  };
  const rx = meanRemove(ax);
  const ry = meanRemove(ay);
  const rz = meanRemove(az);
  const nfft = Math.min(1024, 1 << Math.floor(Math.log2(n)));
  const px = welchPsd(rx, { fs, nfft });
  const py = welchPsd(ry, { fs, nfft });
  const pz = welchPsd(rz, { fs, nfft });
  const freqs = px.freqs;
  const psd = new Float32Array(px.psd.length);
  for (let k = 0; k < psd.length; k++) psd[k] = px.psd[k] + py.psd[k] + pz.psd[k];

  // Integrate PSD in 8.0–12.5 Hz band → band power → RMS
  let bandPower = 0;
  let peakPsd = 0;
  let peakHz = 0;
  let totalPower = 0;
  const bandMask = [];
  for (let k = 0; k < freqs.length; k++) {
    const f = freqs[k];
    totalPower += psd[k];
    if (f >= 8.0 && f <= 12.5) {
      bandPower += psd[k];
      bandMask.push(k);
      if (psd[k] > peakPsd) {
        peakPsd = psd[k];
        peakHz = f;
      }
    }
  }
  // Welch periodogram integrates to signal variance → sqrt(bandPower) is the
  // band RMS in the input units (mG for our IMU simulator).
  const bandRmsMg = Math.sqrt(Math.max(bandPower, 0));
  const bandFraction = totalPower > 0 ? bandPower / totalPower : 0;
  const tremorIndex = bandFraction * 100;

  // Clinical classification
  let classification = 'Normal Physiological Tremor';
  let severity = 'normal';
  if (peakHz >= 8 && peakHz <= 12.5 && tremorIndex > 45 && bandRmsMg > 40) {
    classification = 'Thyrotoxic Fine Postural Tremor (β-adrenergic)';
    severity = tremorIndex > 70 ? 'severe' : 'moderate';
  } else if (tremorIndex > 30) {
    classification = 'Enhanced Physiological Tremor';
    severity = 'mild';
  }

  return {
    freqs,
    psd,
    bandRmsMg,
    peakHz,
    tremorIndex,
    bandFraction,
    classification,
    severity,
    sampleCount: n,
    fs,
  };
}

/**
 * Auto-correlation based pitch track + shimmer/jitter for sustained /a/ phonation.
 * Simulates a hypothyroid vocal-fold myxedema profile: lowered f0, elevated jitter/shimmer,
 * reduced HNR from Reinke's space mucopolysaccharide thickening.
 */
export function generatePhonation({
  seconds = 5,
  fs = 16000,
  f0Hz = 148,
  jitterPct = 2.8,
  shimmerDb = 0.9,
  hnrDb = 12,
  seed = 7,
} = {}) {
  const n = Math.floor(seconds * fs);
  const rng = mulberry32(seed);
  const signal = new Float32Array(n);
  let phase = 0;
  let cycleLen = fs / f0Hz;
  let amp = 1.0;
  let lastPeriodSamples = cycleLen;
  for (let i = 0; i < n; i++) {
    // Per-cycle period perturbation (jitter)
    if (i % Math.round(lastPeriodSamples) === 0) {
      const j = 1 + ((rng() - 0.5) * 2 * jitterPct) / 100;
      lastPeriodSamples = cycleLen * j;
      const s = 1 + ((rng() - 0.5) * 2 * Math.pow(10, shimmerDb / 20) - 1) * 0.5;
      amp = s;
    }
    phase += (2 * Math.PI) / lastPeriodSamples;
    if (phase > 2 * Math.PI) phase -= 2 * Math.PI;
    // Glottal-ish source: sum of harmonics with spectral tilt
    let v = 0;
    for (let h = 1; h <= 8; h++) {
      v += (amp / h) * Math.sin(phase * h + h * 0.3);
    }
    // Add aspiration noise scaled by HNR
    const noiseAmp = Math.pow(10, -hnrDb / 20);
    v += noiseAmp * (rng() - 0.5) * 2 * 2.5;
    signal[i] = v * 0.3;
  }
  return { signal, fs, seconds };
}

/**
 * Extract f0 (auto-correlation), jitter %, shimmer dB, HNR from phonation signal.
 */
export function analyzePhonation({ signal, fs }) {
  const n = signal.length;
  // Estimate f0 via normalized auto-correlation in 60–400 Hz lag range
  const minLag = Math.floor(fs / 400);
  const maxLag = Math.floor(fs / 60);
  let bestLag = minLag;
  let bestCorr = -Infinity;
  // Remove mean
  let mean = 0;
  for (let i = 0; i < n; i++) mean += signal[i];
  mean /= n;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = signal[i] - mean;

  for (let lag = minLag; lag <= maxLag && lag < n - 1; lag++) {
    let sum = 0;
    let norm1 = 0;
    let norm2 = 0;
    const lim = Math.min(n - lag, Math.floor(fs * 0.5));
    for (let i = 0; i < lim; i++) {
      sum += x[i] * x[i + lag];
      norm1 += x[i] * x[i];
      norm2 += x[i + lag] * x[i + lag];
    }
    const corr = sum / (Math.sqrt(norm1 * norm2) + 1e-12);
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  const f0 = fs / bestLag;

  // Cycle-by-cycle jitter & shimmer
  const periods = [];
  let i = 0;
  while (i < n - maxLag) {
    // find next zero-crossing with positive slope after current
    while (i < n - 1 && !(x[i] <= 0 && x[i + 1] > 0)) i++;
    if (i >= n - 1) break;
    periods.push(i);
    i += Math.max(1, Math.floor(bestLag * 0.6));
  }
  let jitter = 0;
  let shimmer = 0;
  let count = 0;
  const amps = [];
  for (let p = 1; p < periods.length; p++) {
    const T0 = periods[p] - periods[p - 1];
    const prev = periods[p - 1];
    if (T0 > minLag && T0 < maxLag) {
      let a = 0;
      for (let k = prev; k < periods[p]; k++) a += Math.abs(x[k]);
      a /= T0;
      amps.push(a);
      if (p >= 2) {
        const Tprev = periods[p - 1] - periods[p - 2];
        if (Tprev > 0) jitter += Math.abs(T0 - Tprev) / Tprev;
        count++;
      }
    }
  }
  jitter = count > 0 ? (jitter / count) * 100 : 0;
  let shCount = 0;
  for (let a = 1; a < amps.length; a++) {
    if (amps[a - 1] > 0) {
      shimmer += Math.abs(amps[a] - amps[a - 1]) / amps[a - 1];
      shCount++;
    }
  }
  shimmer = shCount > 0 ? (shimmer / shCount) * 100 : 0;
  const shimmerDb = 20 * Math.log10(1 + shimmer / 100 + 1e-9);

  // HNR: ratio of periodic to aperiodic energy via autocorrelation peak
  const hnrDb = bestCorr > 0 && bestCorr < 1
    ? 10 * Math.log10(bestCorr / (1 - bestCorr + 1e-9))
    : 30;

  // Myxedema detection heuristics
  let classification = 'Normal Vocal Fold Function';
  let severity = 'normal';
  if (f0 < 165 && jitter > 1.5 && hnrDb < 18) {
    classification = "Hypothyroid Vocal Fold Myxedema (Reinke's Edema)";
    severity = jitter > 3 || hnrDb < 12 ? 'severe' : 'moderate';
  } else if (jitter > 1.0 || hnrDb < 20) {
    classification = 'Mild Vocal Fold Dysphonia';
    severity = 'mild';
  }

  return { f0, jitterPct: jitter, shimmerDb, hnrDb, classification, severity, cycleCount: periods.length };
}

export const VOCAL_PRESETS = Object.freeze([
  { id: 'normal', label: 'Healthy Female /a/ (f0 ≈ 210 Hz)', icon: '🎵', params: { f0Hz: 210, jitterPct: 0.7, shimmerDb: 0.35, hnrDb: 24, seed: 3 } },
  { id: 'myxedema', label: "Severe Reinke's Myxedema (f0 ↓, jitter ↑)", icon: '🫁', params: { f0Hz: 132, jitterPct: 4.2, shimmerDb: 1.4, hnrDb: 9, seed: 11 } },
  { id: 'mild', label: 'Mild Hypothyroid Dysphonia', icon: ' whisper', params: { f0Hz: 168, jitterPct: 2.1, shimmerDb: 0.8, hnrDb: 14, seed: 5 } },
  { id: 'male', label: 'Healthy Male /a/ (f0 ≈ 118 Hz)', icon: '🎤', params: { f0Hz: 118, jitterPct: 0.6, shimmerDb: 0.3, hnrDb: 26, seed: 9 } },
]);

/* ────────────────────────────────────────────────────────────────────────────
 * LEVOTHYROXINE GASTRIC CHELATION & WEIGHT-BASED DOSING SHIELD
 * ──────────────────────────────────────────────────────────────────────────── */

export const CHELATORS = Object.freeze([
  { id: 'calcium', label: 'Calcium Carbonate', lossPct: 38, icon: '🦴' },
  { id: 'iron', label: 'Ferrous Sulfate', lossPct: 45, icon: '🧲' },
  { id: 'coffee', label: 'Espresso / Coffee', lossPct: 27, icon: '☕' },
  { id: 'ppi', label: 'Proton Pump Inhibitor', lossPct: 24, icon: '💊' },
  { id: 'fiber', label: 'Dietary Fiber / Walnuts', lossPct: 18, icon: '🥗' },
]);

/**
 * Fractional absorption loss as a function of time gap Δt ∈ [0, 240] min.
 * Chelation effect decays with a half-life ~45 min after co-administration.
 * F_chelated(Δt) = lossPct · 2^(-Δt/45) → absorbed fraction = 1 − F_chelated/100
 */
export function chelationLoss({ deltaMinutes, chelatorId }) {
  const chel = CHELATORS.find((c) => c.id === chelatorId) ?? CHELATORS[2];
  const dt = clamp(deltaMinutes, 0, 240);
  const effectiveLoss = chel.lossPct * Math.pow(2, -dt / 45);
  const absorbedFraction = clamp(1 - effectiveLoss / 100, 0, 1);
  return { effectiveLossPct: effectiveLoss, absorbedFraction, chelator: chel };
}

/**
 * Full LT4 shield: compute dose + chelation-adjusted absorbed dose.
 * regimens: standard 1.6 µg/kg, thyroidectomy cancer 1.8–2.0 µg/kg, pregnancy +25–30%.
 */
export function computeLt4Shield({
  weightKg,
  regimen = 'standard', // 'standard' | 'cancer' | 'pregnancy'
  chelatorId = 'coffee',
  deltaMinutes = 0,
  heightCm = null,
  bodyFatPct = null,
}) {
  let perKg = 1.6;
  let regimenLabel = 'Full replacement (1.6 µg/kg)';
  if (regimen === 'cancer') {
    perKg = 1.9;
    regimenLabel = 'TSH-suppression post-thyroidectomy (1.8–2.0 µg/kg)';
  } else if (regimen === 'pregnancy') {
    perKg = 1.6 * 1.275; // +27.5% midpoint hCG/TBG expansion
    regimenLabel = 'Pregnancy hCG/TBG expansion (+25–30%)';
  }

  // Ideal body weight (Devine formula) fallback
  let dosingWeight = weightKg;
  if (heightCm) {
    const heightM = heightCm / 100;
    const ibwMale = 50 + 2.3 * ((heightM * 39.37) - 60);
    const ibwFemale = 45.5 + 2.3 * ((heightM * 39.37) - 60);
    const ibw = (ibwMale + ibwFemale) / 2;
    dosingWeight = weightKg > ibw * 1.2 ? ibw : weightKg; // use IBW if obese
  }

  const fullDoseMcg = perKg * dosingWeight;
  const { effectiveLossPct, absorbedFraction } = chelationLoss({ deltaMinutes, chelatorId });
  const absorbedDose = fullDoseMcg * absorbedFraction;
  const deficitMcg = fullDoseMcg - absorbedDose;

  // Weekly deficit in mcg → clinically meaningful if > 100 mcg/wk
  const weeklyDeficit = deficitMcg * 7;
  const clinicalAlert = weeklyDeficit > 150;

  let advice = 'No significant chelation risk at this timing.';
  if (effectiveLossPct > 30) {
    advice = `Critical: ${effectiveLossPct.toFixed(0)}% of your LT4 dose is chelated. Separate by ≥ 4 hours.`;
  } else if (effectiveLossPct > 15) {
    advice = `Moderate: ${effectiveLossPct.toFixed(0)}% absorption loss. Take LT4 on an empty stomach 60 min before.`;
  } else if (effectiveLossPct > 5) {
    advice = `Mild: ${effectiveLossPct.toFixed(0)}% loss. A 2-hour gap is acceptable.`;
  }

  return {
    regimenLabel,
    dosingWeight,
    fullDoseMcg,
    effectiveLossPct,
    absorbedFraction,
    absorbedDose,
    deficitMcg,
    weeklyDeficit,
    clinicalAlert,
    advice,
    roundedDoseMcg: Math.round(fullDoseMcg / 12.5) * 12.5, // tablet strengths 12.5–200
  };
}

/**
 * 8–12 Hz tremor spectrogram heat data for canvas rendering.
 */
export function tremorSpectrogramRows(analysis, rows = 48) {
  const { freqs, psd } = analysis;
  const fMin = 0;
  const fMax = 40;
  const cols = 96;
  const grid = [];
  let maxP = 1e-12;
  for (let k = 0; k < freqs.length; k++) if (psd[k] > maxP) maxP = psd[k];
  for (let r = 0; r < rows; r++) {
    const row = new Float32Array(cols);
    const fLo = fMax - ((r + 1) / rows) * (fMax - fMin);
    const fHi = fMax - (r / rows) * (fMax - fMin);
    for (let c = 0; c < cols; c++) {
      const cLo = fMin + (c / cols) * (fMax - fMin);
      const cHi = fMin + ((c + 1) / cols) * (fMax - fMin);
      let acc = 0;
      let cnt = 0;
      for (let k = 0; k < freqs.length; k++) {
        if (freqs[k] >= cLo && freqs[k] < cHi && freqs[k] >= fLo && freqs[k] < fHi) {
          acc += psd[k];
          cnt++;
        }
      }
      row[c] = cnt > 0 ? Math.log10(1 + (acc / cnt) / maxP * 9) / Math.log10(10) : 0;
    }
    grid.push(row);
  }
  return grid;
}

export default {
  SPINA_CONSTANTS,
  UNIT_CONVERSIONS,
  NORMAL_RANGES,
  evaluateThyroidPanel,
  computeSpinaGT,
  computeSpinaGD,
  computeTSHI,
  computeTTSI,
  THYROID_PRESETS,
  generateTremorWaveform,
  welchPsd,
  analyzeTremorBand,
  generatePhonation,
  analyzePhonation,
  VOCAL_PRESETS,
  CHELATORS,
  chelationLoss,
  computeLt4Shield,
  tremorSpectrogramRows,
};
