<script setup>
/**
 * HpaCortisolSteroidLab.vue — Module 2
 * Coupled CRH–ACTH–Cortisol RK4 ultradian/circadian solver, Pruessner CAR
 * AUCg/AUCi integrator, corticosteroid potency equivalence and the
 * logarithmic physiological HPA-recovery taper architect.
 */
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import {
  solveHpaRk4,
  HPA_PRESETS,
  computeCarAuc,
  CAR_PRESETS,
  CORTICOSTEROIDS,
  toHydrocortisoneEquivalent,
  generateTaperSchedule,
} from '../../engines/hpaCortisolSteroidEngine.js';
import { vault } from '../../db/indexedDbEndoVault.js';

const props = defineProps({ role: { type: String, default: 'patient' } });

/* ── RK4 solver ───────────────────────────────────────────────────────────── */
const activeHpaPreset = ref('healthy');
const overrides = reactive({
  ultradianAmp: 0.42,
  circadianAmp: 0.9,
  kBasal: 0.55,
  gamma3: 0.045,
  KiGR: 180,
  nH: 2.4,
  circadianPhase: 0,
});

const sim = computed(() =>
  solveHpaRk4(
    {
      ultradianAmp: overrides.ultradianAmp,
      circadianAmp: overrides.circadianAmp,
      kBasal: overrides.kBasal,
      gamma3: overrides.gamma3,
      KiGR: overrides.KiGR,
      nH: overrides.nH,
      circadianPhase: overrides.circadianPhase,
    },
    24
  )
);

function applyHpaPreset(p) {
  activeHpaPreset.value = p.id;
  Object.assign(overrides, p.overrides);
  haptic();
}

function haptic() {
  try { navigator.vibrate?.(18); } catch { /* noop */ }
}

const cortisolCanvas = ref(null);
const showLayers = reactive({ cort: true, acth: true, crh: true });

function drawHpaCurve() {
  const cv = cortisolCanvas.value;
  const s = sim.value;
  if (!cv) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = cv.getBoundingClientRect();
  cv.width = rect.width * dpr;
  cv.height = rect.height * dpr;
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = rect.width;
  const H = rect.height;

  const theme = document.documentElement.dataset.theme ?? 'obsidian';
  const dark = theme !== 'daylight';
  ctx.fillStyle = dark ? 'rgba(2,6,23,0.92)' : 'rgba(241,245,249,0.92)';
  ctx.fillRect(0, 0, W, H);

  const pad = { l: 44, r: 12, t: 14, b: 26 };
  const mapX = (t) => pad.l + (t / 24) * (W - pad.l - pad.r);
  // cortisol axis 0–450 nmol/L; ACTH/CRH scaled to 0–1 normalized band
  const maxC = Math.max(400, ...s.cort) * 1.1;
  const mapYc = (c) => H - pad.b - (c / maxC) * (H - pad.t - pad.b);
  const maxA = Math.max(...s.acth) * 1.15;
  const maxR = Math.max(...s.crh) * 1.15;
  const mapYa = (a) => H - pad.b - (a / maxA) * (H - pad.t - pad.b);
  const mapYr = (r) => H - pad.b - (r / maxR) * (H - pad.t - pad.b);

  // grid + circadian shading (night 22–06 dark)
  ctx.fillStyle = dark ? 'rgba(15,23,42,0.55)' : 'rgba(30,41,59,0.10)';
  ctx.fillRect(mapX(0), pad.t, mapX(6) - mapX(0), H - pad.t - pad.b);
  ctx.fillRect(mapX(22), pad.t, mapX(24) - mapX(22), H - pad.t - pad.b);
  ctx.strokeStyle = dark ? 'rgba(148,163,184,0.15)' : 'rgba(100,116,139,0.2)';
  for (let h = 0; h <= 24; h += 3) {
    ctx.beginPath();
    ctx.moveTo(mapX(h), pad.t);
    ctx.lineTo(mapX(h), H - pad.b);
    ctx.stroke();
    ctx.fillStyle = dark ? '#64748b' : '#475569';
    ctx.font = '9px monospace';
    ctx.fillText(`${h}:00`, mapX(h) - 10, H - 8);
  }
  for (let c = 0; c <= maxC; c += 100) {
    const y = mapYc(c);
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(W - pad.r, y);
    ctx.stroke();
    ctx.fillStyle = dark ? '#64748b' : '#475569';
    ctx.fillText(`${c}`, 12, y + 3);
  }

  // Night label
  ctx.fillStyle = dark ? 'rgba(148,163,184,0.5)' : 'rgba(100,116,139,0.6)';
  ctx.font = '9px sans-serif';
  ctx.fillText('🌙 night', mapX(1), pad.t + 12);
  ctx.fillText('☀️ wake CAR', mapX(6.2), pad.t + 12);

  function strokeSeries(arr, mapY, color, width, glow) {
    ctx.beginPath();
    for (let i = 0; i < arr.length; i++) {
      const x = mapX(s.tHours[i]);
      const y = mapY(arr[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (glow) {
      ctx.shadowColor = color;
      ctx.shadowBlur = 8;
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  if (showLayers.crh) strokeSeries(s.crh, mapYr, 'rgba(139,92,246,0.75)', 1.3, false);
  if (showLayers.acth) strokeSeries(s.acth, mapYa, 'rgba(6,182,212,0.85)', 1.5, false);
  if (showLayers.cort) {
    // fill under cortisol
    ctx.beginPath();
    ctx.moveTo(mapX(s.tHours[0]), H - pad.b);
    for (let i = 0; i < s.cort.length; i++) ctx.lineTo(mapX(s.tHours[i]), mapYc(s.cort[i]));
    ctx.lineTo(mapX(s.tHours[s.tHours.length - 1]), H - pad.b);
    ctx.closePath();
    ctx.fillStyle = dark ? 'rgba(249,115,22,0.16)' : 'rgba(249,115,22,0.14)';
    ctx.fill();
    strokeSeries(s.cort, mapYc, '#f97316', 2.4, true);
  }

  // CAR window highlight 0–60 min
  ctx.strokeStyle = 'rgba(245,158,11,0.7)';
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(mapX(0), pad.t, mapX(1) - mapX(0), H - pad.t - pad.b);
  ctx.setLineDash([]);
  ctx.fillStyle = '#fbbf24';
  ctx.font = 'bold 9px monospace';
  ctx.fillText('CAR', mapX(0.05), pad.t + 26);

  // peak / nadir markers
  const peakIdx = s.cort.indexOf(Math.max(...s.cort));
  const troughIdx = s.cort.indexOf(Math.min(...s.cort));
  for (const [idx, lbl, col] of [[peakIdx, 'PEAK', '#f43f5e'], [troughIdx, 'NADIR', '#22d3ee']]) {
    const x = mapX(s.tHours[idx]);
    const y = mapYc(s.cort[idx]);
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.fillStyle = col;
    ctx.font = 'bold 9px monospace';
    ctx.fillText(`${lbl} ${s.cort[idx].toFixed(0)}`, Math.min(x + 7, W - 78), y - 6);
  }
}

/* ── CAR AUC ──────────────────────────────────────────────────────────────── */
const activeCarPreset = ref('robust');
const carPoints = ref(CAR_PRESETS[0].points.map((p) => ({ ...p })));

const carResult = computed(() => computeCarAuc(carPoints.value));

function applyCarPreset(p) {
  activeCarPreset.value = p.id;
  carPoints.value = p.points.map((x) => ({ ...x }));
}

const carCanvas = ref(null);
function drawCarCurve() {
  const cv = carCanvas.value;
  const r = carResult.value;
  if (!cv || !r.valid) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = cv.getBoundingClientRect();
  cv.width = rect.width * dpr;
  cv.height = rect.height * dpr;
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = rect.width;
  const H = rect.height;
  const dark = (document.documentElement.dataset.theme ?? 'obsidian') !== 'daylight';
  ctx.fillStyle = dark ? 'rgba(2,6,23,0.92)' : 'rgba(241,245,249,0.92)';
  ctx.fillRect(0, 0, W, H);

  const pad = { l: 40, r: 14, t: 14, b: 30 };
  const pts = r.points;
  const tMax = Math.max(...pts.map((p) => p.tMin));
  const vMax = Math.max(...pts.map((p) => p.value)) * 1.18;
  const mapX = (t) => pad.l + (t / tMax) * (W - pad.l - pad.r);
  const mapY = (v) => H - pad.b - (v / vMax) * (H - pad.t - pad.b);

  // AUCg trapezoids
  ctx.fillStyle = 'rgba(139,92,246,0.16)';
  for (let i = 0; i < pts.length - 1; i++) {
    const x0 = mapX(pts[i].tMin);
    const x1 = mapX(pts[i + 1].tMin);
    ctx.beginPath();
    ctx.moveTo(x0, H - pad.b);
    ctx.lineTo(x0, mapY(pts[i].value));
    ctx.lineTo(x1, mapY(pts[i + 1].value));
    ctx.lineTo(x1, H - pad.b);
    ctx.closePath();
    ctx.fill();
  }
  // baseline C1 for AUCi
  ctx.strokeStyle = 'rgba(244,63,94,0.7)';
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(pad.l, mapY(pts[0].value));
  ctx.lineTo(W - pad.r, mapY(pts[0].value));
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#fb7185';
  ctx.font = '9px monospace';
  ctx.fillText('C₁ baseline (AUCi = AUCg − C₁·ΣΔt)', pad.l + 6, mapY(pts[0].value) - 5);

  // curve
  ctx.beginPath();
  pts.forEach((p, i) => {
    const x = mapX(p.tMin);
    const y = mapY(p.value);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 2.6;
  ctx.shadowColor = '#f59e0b';
  ctx.shadowBlur = 9;
  ctx.stroke();
  ctx.shadowBlur = 0;

  // points + labels
  pts.forEach((p) => {
    const x = mapX(p.tMin);
    const y = mapY(p.value);
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#fbbf24';
    ctx.fill();
    ctx.strokeStyle = dark ? '#020617' : '#fff';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = dark ? '#e2e8f0' : '#0f172a';
    ctx.font = '9px sans-serif';
    ctx.fillText(`${p.value}`, x - 8, y - 9);
    ctx.fillStyle = dark ? '#94a3b8' : '#475569';
    ctx.fillText(p.label, x - 16, H - 12);
  });
}

function addCarPoint() {
  const last = carPoints.value[carPoints.value.length - 1];
  carPoints.value.push({
    tMin: (last?.tMin ?? 0) + 60,
    value: Math.max(1, (last?.value ?? 10) * 0.75),
    label: `+${((last?.tMin ?? 0) + 60) / 60}h`,
  });
}
function removeCarPoint() {
  if (carPoints.value.length > 2) carPoints.value.pop();
}

/* ── Steroid taper ────────────────────────────────────────────────────────── */
const taper = reactive({
  steroidId: 'prednisone',
  startDoseMg: 20,
  weeks: 16,
  currentWeek: 0,
});
const taperResult = computed(() => generateTaperSchedule({ ...taper }));

const taperCanvas = ref(null);
function drawTaperChart() {
  const cv = taperCanvas.value;
  const r = taperResult.value;
  if (!cv) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = cv.getBoundingClientRect();
  cv.width = rect.width * dpr;
  cv.height = rect.height * dpr;
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = rect.width;
  const H = rect.height;
  const dark = (document.documentElement.dataset.theme ?? 'obsidian') !== 'daylight';
  ctx.fillStyle = dark ? 'rgba(2,6,23,0.92)' : 'rgba(241,245,249,0.92)';
  ctx.fillRect(0, 0, W, H);

  const sched = r.schedule;
  if (!sched.length) return;
  const pad = { l: 40, r: 14, t: 16, b: 28 };
  const maxHce = Math.max(...sched.map((s) => s.hceMgPerDay)) * 1.1;
  const mapX = (w) => pad.l + (w / Math.max(1, sched[sched.length - 1].week)) * (W - pad.l - pad.r);
  const mapY = (v) => H - pad.b - (v / maxHce) * (H - pad.t - pad.b);

  // zones
  ctx.fillStyle = 'rgba(244,63,94,0.10)';
  ctx.fillRect(pad.l, pad.t, W - pad.l - pad.r, mapY(7.5) - pad.t);
  ctx.fillStyle = 'rgba(245,158,11,0.10)';
  ctx.fillRect(pad.l, mapY(7.5), W - pad.l - pad.r, mapY(5) - mapY(7.5));
  ctx.fillStyle = 'rgba(20,184,166,0.10)';
  ctx.fillRect(pad.l, mapY(5), W - pad.l - pad.r, H - pad.b - mapY(5));
  ctx.font = '9px sans-serif';
  ctx.fillStyle = '#fb7185';
  ctx.fillText('RAPID >7.5 mg HCE', pad.l + 6, pad.t + 12);
  ctx.fillStyle = '#fbbf24';
  ctx.fillText('TRANSITION 5–7.5', pad.l + 6, mapY(7.5) + 12);
  ctx.fillStyle = '#2dd4bf';
  ctx.fillText('SLOW LOG <5 mg HCE (1 mg q1–2wk)', pad.l + 6, mapY(5) + 12);

  // step line (HCE)
  ctx.beginPath();
  sched.forEach((s, i) => {
    const x = mapX(s.week);
    const y = mapY(s.hceMgPerDay);
    if (i === 0) ctx.moveTo(x, y);
    else {
      ctx.lineTo(x, mapY(sched[i - 1].hceMgPerDay));
      ctx.lineTo(x, y);
    }
  });
  ctx.strokeStyle = '#8b5cf6';
  ctx.lineWidth = 2.4;
  ctx.shadowColor = '#8b5cf6';
  ctx.shadowBlur = 8;
  ctx.stroke();
  ctx.shadowBlur = 0;

  // active week marker
  const aw = sched.find((s) => s.week === taper.currentWeek) ?? sched[0];
  const ax = mapX(aw.week);
  ctx.strokeStyle = '#22d3ee';
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(ax, pad.t);
  ctx.lineTo(ax, H - pad.b);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(ax, mapY(aw.hceMgPerDay), 5.5, 0, Math.PI * 2);
  ctx.fillStyle = '#22d3ee';
  ctx.fill();

  ctx.fillStyle = dark ? '#94a3b8' : '#475569';
  ctx.font = '9px monospace';
  for (let w = 0; w <= sched[sched.length - 1].week; w += 2) {
    ctx.fillText(`W${w}`, mapX(w) - 7, H - 10);
  }
  for (let v = 0; v <= maxHce; v += Math.max(5, Math.round(maxHce / 6))) {
    ctx.fillText(`${v}`, 14, mapY(v) + 3);
  }
}

const eqTable = computed(() =>
  CORTICOSTEROIDS.map((s) => ({
    ...s,
    hcEquivalent: toHydrocortisoneEquivalent(s.refMg, s.id),
  }))
);

function saveHpa() {
  const s = sim.value;
  vault.saveHpaRecord({
    kind: 'rk4',
    preset: activeHpaPreset.value,
    overrides: { ...overrides },
    meta: s.meta,
    car: { points: carPoints.value, result: { aucG: carResult.value.aucG, aucI: carResult.value.aucI, surgePct: carResult.value.surgePct } },
    taper: { input: { ...taper }, schedule: taperResult.value.schedule },
  }).then(() => haptic());
}

let resizeObs = null;
watch([sim, carPoints, taperResult], () => nextTick(() => {
  drawHpaCurve();
  drawCarCurve();
  drawTaperChart();
}), { deep: true });

onMounted(() => {
  nextTick(() => {
    drawHpaCurve();
    drawCarCurve();
    drawTaperChart();
  });
  resizeObs = new ResizeObserver(() => {
    drawHpaCurve();
    drawCarCurve();
    drawTaperChart();
  });
  if (cortisolCanvas.value) resizeObs.observe(cortisolCanvas.value);
});
onBeforeUnmount(() => resizeObs?.disconnect());
</script>

<template>
  <div>
    <div class="module-hero">
      <div class="hero-icon">⚡</div>
      <div>
        <h2>Module 2 · HPA-Axis RK4 Ultradian/Circadian Solver, CAR & Steroid Taper</h2>
        <p>
          4th-order Runge-Kutta integration of coupled CRH–ACTH–Cortisol differential equations
          with Goodwin–Walker Hill feedback, SCN photic drive and 75–110 min secretory pulses;
          Pruessner AUCg/AUCi awakening response; logarithmic physiological HPA-recovery taper.
        </p>
      </div>
    </div>

    <div class="section-label">1-Tap Clinical HPA Phenotype Presets</div>
    <div class="preset-row">
      <button
        v-for="p in HPA_PRESETS"
        :key="p.id"
        class="preset-btn"
        :class="{ active: activeHpaPreset === p.id }"
        @click="applyHpaPreset(p)"
      >
        {{ p.icon }} {{ p.label }}
      </button>
    </div>

    <!-- Solver controls -->
    <div class="card hoverable" style="margin-top: 14px">
      <div class="card-title">
        <span class="emoji">🧠</span> Coupled CRH–ACTH–Cortisol RK4 (24 h)
        <span class="grow"></span>
        <button class="seg-btn" :class="{ active: showLayers.cort }" @click="showLayers.cort = !showLayers.cort">CORT</button>
        <button class="seg-btn" :class="{ active: showLayers.acth }" @click="showLayers.acth = !showLayers.acth">ACTH</button>
        <button class="seg-btn" :class="{ active: showLayers.crh }" @click="showLayers.crh = !showLayers.crh">CRH</button>
      </div>

      <div class="grid-3" v-if="props.role !== 'patient'">
        <div class="slider-row">
          <span class="slider-label">Ultradian amp</span>
          <input v-model.number="overrides.ultradianAmp" type="range" min="0" max="1" step="0.01" />
          <span class="slider-val">{{ overrides.ultradianAmp.toFixed(2) }}</span>
        </div>
        <div class="slider-row">
          <span class="slider-label">Circadian amp</span>
          <input v-model.number="overrides.circadianAmp" type="range" min="0" max="1.5" step="0.01" />
          <span class="slider-val">{{ overrides.circadianAmp.toFixed(2) }}</span>
        </div>
        <div class="slider-row">
          <span class="slider-label">k_basal</span>
          <input v-model.number="overrides.kBasal" type="range" min="0.1" max="2" step="0.01" />
          <span class="slider-val">{{ overrides.kBasal.toFixed(2) }}</span>
        </div>
        <div class="slider-row">
          <span class="slider-label">γ₃ (cort clearance)</span>
          <input v-model.number="overrides.gamma3" type="range" min="0.01" max="0.12" step="0.001" />
          <span class="slider-val">{{ overrides.gamma3.toFixed(3) }}</span>
        </div>
        <div class="slider-row">
          <span class="slider-label">K_i,GR (nmol/L)</span>
          <input v-model.number="overrides.KiGR" type="range" min="60" max="600" step="5" />
          <span class="slider-val">{{ overrides.KiGR }}</span>
        </div>
        <div class="slider-row">
          <span class="slider-label">SCN phase (h)</span>
          <input v-model.number="overrides.circadianPhase" type="range" min="-6" max="14" step="0.5" />
          <span class="slider-val">{{ overrides.circadianPhase }}</span>
        </div>
      </div>
      <div v-else class="pill-note">
        Goodwin–Walker Hill coefficients (n, K_i) and secretory gains unlock under
        <strong>Pro MD</strong> role — switch the header RBAC tier to expose raw parameter overrides.
        Presets below still drive full live simulations.
      </div>

      <canvas ref="cortisolCanvas" class="scope-canvas tall" style="margin-top: 10px"></canvas>
      <div class="scope-legend">
        <span><span class="dot" style="background: #f97316"></span>Cortisol (nmol/L, RK4)</span>
        <span><span class="dot" style="background: #06b6d4"></span>ACTH (scaled)</span>
        <span><span class="dot" style="background: #8b5cf6"></span>CRH (scaled)</span>
        <span><span class="dot" style="background: #f59e0b"></span>CAR window</span>
      </div>

      <div class="grid-4" style="margin-top: 12px">
        <div class="metric warn">
          <div class="metric-label">Peak Cortisol</div>
          <div class="metric-value">{{ sim.meta.peak.toFixed(0) }}<span class="unit">nmol/L</span></div>
        </div>
        <div class="metric info">
          <div class="metric-label">Trough ({{ sim.meta.troughHour.toFixed(1) }}h)</div>
          <div class="metric-value">{{ sim.meta.trough.toFixed(0) }}<span class="unit">nmol/L</span></div>
        </div>
        <div class="metric" :class="sim.meta.hasMidnightNadir ? 'ok' : 'bad'">
          <div class="metric-label">Midnight / Peak</div>
          <div class="metric-value">{{ (sim.meta.midnightRatio * 100).toFixed(0) }}<span class="unit">%</span></div>
        </div>
        <div class="metric" :class="sim.meta.dcsPerHour < -0.01 ? 'ok' : 'bad'">
          <div class="metric-label">Diurnal Slope</div>
          <div class="metric-value">{{ sim.meta.dcsPerHour.toFixed(3) }}<span class="unit">log/h</span></div>
        </div>
      </div>
      <div class="alert" :class="sim.meta.hasMidnightNadir && sim.meta.pulseCount > 6 ? 'ok' : 'warn'">
        Ultradian pulses detected: {{ sim.meta.pulseCount }} (75–110 min band) ·
        AM/PM ratio {{ sim.meta.amPmRatio.toFixed(2) }} ·
        Midnight nadir {{ sim.meta.hasMidnightNadir ? 'PRESERVED ✅' : 'LOST ⚠️ (Cushing pattern)' }}
        <template v-if="props.role !== 'patient'">
          · params: k₃={{ sim.meta.params.k3 }}, τ_adrenal={{ sim.meta.params.tauAdrenal }} min, n_H={{ sim.meta.params.nH }}
        </template>
      </div>
      <div class="row" style="margin-top: 10px">
        <button class="icon-btn" @click="saveHpa">💾 Save Simulation to Vault</button>
      </div>
    </div>

    <!-- CAR -->
    <div class="grid-2" style="margin-top: 14px">
      <div class="card hoverable">
        <div class="card-title"><span class="emoji">🌅</span> Pruessner CAR AUCg / AUCi</div>
        <div class="preset-row" style="margin-bottom: 10px">
          <button
            v-for="p in CAR_PRESETS"
            :key="p.id"
            class="preset-btn"
            :class="{ active: activeCarPreset === p.id }"
            @click="applyCarPreset(p)"
          >
            {{ p.icon }} {{ p.id }}
          </button>
        </div>
        <canvas ref="carCanvas" class="scope-canvas"></canvas>
        <div class="table-scroll" style="margin-top: 10px; max-height: 170px">
          <table class="data-table">
            <thead>
              <tr><th>Timepoint</th><th>t (min)</th><th>Cortisol</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="(p, i) in carPoints" :key="i">
                <td>
                  <input v-model="p.label" style="width: 110px; font-size: 11px" />
                </td>
                <td><input v-model.number="p.tMin" type="number" style="width: 74px" /></td>
                <td><input v-model.number="p.value" type="number" step="0.1" style="width: 74px" /></td>
                <td>
                  <button class="seg-btn" @click="carPoints.splice(i, 1)" title="Remove">✕</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="row" style="margin-top: 8px">
          <button class="seg-btn" @click="addCarPoint">+ Point</button>
          <button class="seg-btn" @click="removeCarPoint">− Point</button>
        </div>
        <div class="grid-4" style="margin-top: 10px">
          <div class="metric info">
            <div class="metric-label">AUC_G</div>
            <div class="metric-value" style="font-size: 17px">{{ carResult.aucG.toFixed(0) }}</div>
          </div>
          <div class="metric violet">
            <div class="metric-label">AUC_I</div>
            <div class="metric-value" style="font-size: 17px">{{ carResult.aucI.toFixed(0) }}</div>
          </div>
          <div class="metric" :class="carResult.surgePct >= 50 && carResult.surgePct <= 120 ? 'ok' : carResult.surgePct < 20 ? 'bad' : 'warn'">
            <div class="metric-label">Awakening Surge</div>
            <div class="metric-value" style="font-size: 17px">+{{ carResult.surgePct.toFixed(0) }}<span class="unit">%</span></div>
          </div>
          <div class="metric" :class="carResult.slope < -0.01 ? 'ok' : 'bad'">
            <div class="metric-label">DCS</div>
            <div class="metric-value" style="font-size: 17px">{{ carResult.slope.toFixed(3) }}</div>
          </div>
        </div>
        <div class="alert" :class="carResult.surgePct < 20 ? 'bad' : carResult.surgePct > 150 ? 'warn' : 'ok'">
          <strong>{{ carResult.carStatus }}</strong> · {{ carResult.slopeStatus }} —
          trapezoidal AUC_G = Σ(Cⱼ+Cⱼ₊₁)/2·Δt; AUC_I = AUC_G − C₁·ΣΔt. Normal surge +50–120% at +30 min.
        </div>
      </div>

      <!-- Taper -->
      <div class="card hoverable">
        <div class="card-title"><span class="emoji">💊</span> Physiological Steroid Taper Architect</div>
        <div class="grid-3">
          <div>
            <label>Steroid</label>
            <select v-model="taper.steroidId" style="width: 100%; margin-top: 4px">
              <option v-for="s in CORTICOSTEROIDS" :key="s.id" :value="s.id">
                {{ s.icon }} {{ s.label }}
              </option>
            </select>
          </div>
          <div>
            <label>Start dose (mg)</label>
            <input v-model.number="taper.startDoseMg" type="number" min="0.1" step="0.5" style="width: 100%; margin-top: 4px" />
          </div>
          <div>
            <label>Current week</label>
            <input v-model.number="taper.currentWeek" type="number" min="0" :max="taper.weeks" style="width: 100%; margin-top: 4px" />
          </div>
        </div>
        <div class="slider-row" style="margin-top: 10px">
          <span class="slider-label">Taper horizon</span>
          <input v-model.number="taper.weeks" type="range" min="8" max="32" step="1" />
          <span class="slider-val">{{ taper.weeks }} wk</span>
        </div>

        <div class="row tight" style="margin: 8px 0">
          <span class="chip info">Start: {{ taperResult.startDoseMg }} mg {{ taperResult.steroid.label }}</span>
          <span class="chip violet">= {{ taperResult.startHceMg }} mg HCE</span>
        </div>

        <canvas ref="taperCanvas" class="scope-canvas short"></canvas>

        <div class="table-scroll" style="margin-top: 10px; max-height: 168px">
          <table class="data-table">
            <thead>
              <tr><th>Week</th><th>Dose</th><th>HCE mg/d</th><th>Phase</th><th>Axis</th></tr>
            </thead>
            <tbody>
              <tr
                v-for="s in taperResult.schedule"
                :key="s.week"
                :class="{ active: s.week === taper.currentWeek }"
              >
                <td>W{{ s.week }}</td>
                <td>{{ s.doseMg }} mg</td>
                <td>{{ s.hceMgPerDay }}</td>
                <td>
                  <span
                    class="chip"
                    :class="s.phase === 'RAPID_STEP_DOWN' ? 'bad' : s.phase === 'TRANSITION' ? 'warn' : s.phase === 'SLOW_LOG_TAPER' ? 'info' : 'ok'"
                    style="font-size: 9px"
                  >
                    {{ s.phase.replace(/_/g, ' ') }}
                  </span>
                </td>
                <td style="font-size: 10px">{{ s.endogenousSuppression }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="taperResult.schedule[taper.currentWeek]?.bridgeNote" class="alert info">
          🌉 {{ taperResult.schedule[taper.currentWeek].bridgeNote }}
        </div>
      </div>
    </div>

    <!-- Equivalence table -->
    <div class="card hoverable" style="margin-top: 14px">
      <div class="card-title"><span class="emoji">⚖️</span> Glucocorticoid / Mineralocorticoid Potency Equivalence</div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Agent</th><th>Reference dose</th><th>Relative GC</th><th>Relative MC</th>
              <th>Half-life</th><th>= Hydrocortisone equivalent</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in eqTable" :key="s.id">
              <td>{{ s.icon }} {{ s.label }}</td>
              <td class="mono">{{ s.refMg }} mg</td>
              <td class="mono">{{ s.glucocorticoid.toFixed(2) }}×</td>
              <td class="mono">{{ s.mineralocorticoid.toFixed(2) }}×</td>
              <td class="mono">{{ s.halfLifeH }} h</td>
              <td class="mono" style="color: var(--accent-cyan); font-weight: 700">{{ s.hcEquivalent.toFixed(1) }} mg HC</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pill-note" style="margin-top: 10px">
        Hydrocortisone 20 mg = 1× · Prednisone 5 mg = 4× · Methylprednisolone 4 mg = 5× ·
        Dexamethasone 0.75 mg = 26.7× — taper steps rapidly &gt;7.5 mg HCE/d, then 1 mg q1–2 wk
        logarithmic decrement below 5 mg/d while zona fasciculata recovers.
      </div>
    </div>
  </div>
</template>
