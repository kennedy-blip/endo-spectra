<script setup>
/**
 * HormoneIncretinDepotPkLab.vue — Module 4
 * Multi-ester HRT/TRT & GLP-1/GIP flip-flop depot superposition PK C(t),
 * steady-state PTF analytics, Q14D vs Q3.5D micro-dosing comparison,
 * Quemada erythrocytosis viscosity shield & GLP-1 FFM sarcopenia architect.
 */
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import {
  FORMULATIONS,
  INTERVAL_OPTIONS,
  superpositionC,
  steadyStateMetrics,
  compareProtocols,
  getFormulation,
  quemadaViscosity,
  ffmPreservationPlan,
  PK_PRESETS,
} from '../../engines/hormoneIncretinDepotPkEngine.js';
import { vault } from '../../db/indexedDbEndoVault.js';

const props = defineProps({ role: { type: String, default: 'patient' } });

const activePreset = ref('trt_q14_vs_q35');
const cfg = reactive({
  formulationId: 't_cypionate',
  doseMg: 140,
  intervalDays: 14,
  horizonDays: 90,
  cEndogenous: 4,
  tHalfElimDays: 0.7,
});

const formulation = computed(() => getFormulation(cfg.formulationId));

const curve = computed(() => {
  const f = formulation.value;
  return superpositionC({
    formulation: f,
    doseMg: cfg.doseMg,
    intervalDays: cfg.intervalDays,
    horizonDays: cfg.horizonDays,
    stepDays: 0.25,
    cEndogenous: cfg.family === 'incretin' ? 0 : cfg.cEndogenous,
    tHalfElimDays: cfg.tHalfElimDays,
  });
});

const ss = computed(() =>
  steadyStateMetrics({
    t: curve.value.t,
    c: curve.value.c,
    intervalDays: cfg.intervalDays,
    formulation: formulation.value,
  })
);

/* micro-dosing comparison */
const compare = computed(() => {
  const f = formulation.value;
  if (f.family === 'incretin') return [];
  const weekly = (cfg.doseMg * 7) / cfg.intervalDays;
  return compareProtocols({
    formulation: f,
    totalWeeklyMg: weekly,
    protocols: [
      { days: 14, label: 'Q14D (single big bolus)' },
      { days: 7, label: 'Q7D (weekly)' },
      { days: 3.5, label: 'Q3.5D (twice-weekly micro)' },
    ],
  });
});

const ptfReduction = computed(() => {
  if (compare.value.length < 2) return 0;
  const base = compare.value[0].ss.ptfPct;
  const best = compare.value[compare.value.length - 1].ss.ptfPct;
  return base > 0 ? ((base - best) / base) * 100 : 0;
});

function applyPreset(p) {
  activePreset.value = p.id;
  const f = getFormulation(p.config.formulationId);
  cfg.formulationId = p.config.formulationId;
  cfg.doseMg = p.config.doseMg ?? f.defaultDoseMg;
  cfg.intervalDays = p.config.intervalDays ?? f.defaultIntervalDays;
  cfg.horizonDays = p.config.horizonDays ?? 90;
  cfg.tHalfElimDays = p.config.tHalfElimDays ?? (f.family === 'incretin' ? f.tHalfAbsDays * 0.25 : 0.7);
  haptic();
}

function haptic() {
  try { navigator.vibrate?.(18); } catch { /* noop */ }
}

const pkCanvas = ref(null);
const compareCanvas = ref(null);

function drawPk() {
  const cv = pkCanvas.value;
  const c = curve.value;
  const m = ss.value;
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

  const pad = { l: 46, r: 14, t: 18, b: 30 };
  const tMax = cfg.horizonDays;
  const cMax = Math.max(...c.c) * 1.15 || 1;
  const mapX = (t) => pad.l + (t / tMax) * (W - pad.l - pad.r);
  const mapY = (v) => H - pad.b - (v / cMax) * (H - pad.t - pad.b);

  // grid
  ctx.strokeStyle = dark ? 'rgba(148,163,184,0.14)' : 'rgba(100,116,139,0.2)';
  const tStep = tMax > 180 ? 30 : tMax > 45 ? 7 : 1;
  for (let t = 0; t <= tMax; t += tStep) {
    ctx.beginPath();
    ctx.moveTo(mapX(t), pad.t);
    ctx.lineTo(mapX(t), H - pad.b);
    ctx.stroke();
    ctx.fillStyle = dark ? '#64748b' : '#475569';
    ctx.font = '9px monospace';
    ctx.fillText(`${t}d`, mapX(t) - 7, H - 10);
  }
  const yStep = cMax > 40 ? Math.ceil(cMax / 6 / 10) * 10 : Math.max(1, Math.ceil(cMax / 6));
  for (let v = 0; v <= cMax; v += yStep) {
    ctx.beginPath();
    ctx.moveTo(pad.l, mapY(v));
    ctx.lineTo(W - pad.r, mapY(v));
    ctx.stroke();
    ctx.fillStyle = dark ? '#64748b' : '#475569';
    ctx.fillText(`${v}`, 12, mapY(v) + 3);
  }

  // SS band (last interval)
  const bandStart = Math.max(0, m.lastDoseTime - cfg.intervalDays);
  ctx.fillStyle = 'rgba(139,92,246,0.12)';
  ctx.fillRect(mapX(m.lastDoseTime), pad.t, mapX(Math.min(tMax, m.lastDoseTime + cfg.intervalDays)) - mapX(m.lastDoseTime), H - pad.t - pad.b);

  // Cmax/Cmin dashed lines
  ctx.strokeStyle = 'rgba(244,63,94,0.75)';
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(pad.l, mapY(m.cmaxSs));
  ctx.lineTo(W - pad.r, mapY(m.cmaxSs));
  ctx.stroke();
  ctx.fillStyle = '#fb7185';
  ctx.font = 'bold 9px monospace';
  ctx.fillText(`Cmax,ss ${m.cmaxSs.toFixed(2)}`, pad.l + 6, mapY(m.cmaxSs) - 4);
  ctx.strokeStyle = 'rgba(34,211,238,0.75)';
  ctx.beginPath();
  ctx.moveTo(pad.l, mapY(m.cminSs));
  ctx.lineTo(W - pad.r, mapY(m.cminSs));
  ctx.stroke();
  ctx.fillStyle = '#67e8f9';
  ctx.fillText(`Cmin,ss ${m.cminSs.toFixed(2)}`, pad.l + 6, mapY(m.cminSs) + 12);
  ctx.setLineDash([]);

  // dose ticks
  ctx.fillStyle = 'rgba(20,184,166,0.7)';
  for (let mIdx = 0; mIdx * cfg.intervalDays <= tMax; mIdx++) {
    const x = mapX(mIdx * cfg.intervalDays);
    ctx.fillRect(x - 1, pad.t, 2, 8);
  }

  // curve
  ctx.beginPath();
  for (let i = 0; i < c.t.length; i++) {
    const x = mapX(c.t[i]);
    const y = mapY(c.c[i]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  const isInc = formulation.value.family === 'incretin';
  const grad = ctx.createLinearGradient(0, pad.t, 0, H - pad.b);
  if (isInc) {
    grad.addColorStop(0, '#a855f7');
    grad.addColorStop(1, '#06b6d4');
  } else {
    grad.addColorStop(0, '#f97316');
    grad.addColorStop(1, '#14b8a6');
  }
  ctx.strokeStyle = grad;
  ctx.lineWidth = 2.4;
  ctx.shadowColor = isInc ? '#a855f7' : '#f97316';
  ctx.shadowBlur = 9;
  ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.fillStyle = dark ? '#94a3b8' : '#475569';
  ctx.font = '10px sans-serif';
  ctx.fillText(`C(t) superposition · ${formulation.value.label} · τ=${cfg.intervalDays} d · D=${cfg.doseMg} mg`, pad.l, pad.t - 5);
}

function drawCompare() {
  const cv = compareCanvas.value;
  const rows = compare.value;
  if (!cv || !rows.length) return;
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

  const pad = { l: 46, r: 14, t: 20, b: 34 };
  const allC = rows.flatMap((r) => Array.from(r.curve.c));
  const cMax = Math.max(...allC) * 1.1 || 1;
  const tMax = Math.min(60, cfg.horizonDays);
  const mapX = (t) => pad.l + (t / tMax) * (W - pad.l - pad.r);
  const mapY = (v) => H - pad.b - (v / cMax) * (H - pad.t - pad.b);

  const colors = ['#f43f5e', '#f59e0b', '#14b8a6'];
  rows.forEach((r, ri) => {
    const t = r.curve.t;
    const c = r.curve.c;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < t.length; i++) {
      if (t[i] > tMax) break;
      const x = mapX(t[i]);
      const y = mapY(c[i]);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = colors[ri % colors.length];
    ctx.lineWidth = 2.1;
    ctx.setLineDash(ri === 1 ? [6, 3] : ri === 2 ? [2, 3] : []);
    ctx.stroke();
    ctx.setLineDash([]);
  });

  ctx.font = 'bold 10px sans-serif';
  rows.forEach((r, ri) => {
    ctx.fillStyle = colors[ri % colors.length];
    ctx.fillText(
      `${r.label} — PTF ${r.ss.ptfPct.toFixed(0)}%${r.ptfReductionVsFirst != null && ri > 0 ? ` (−${r.ptfReductionVsFirst.toFixed(0)}%)` : ''}`,
      pad.l + 6 + ri * 0,
      pad.t + 4 + ri * 14
    );
  });

  ctx.fillStyle = dark ? '#64748b' : '#475569';
  ctx.font = '9px monospace';
  for (let t = 0; t <= tMax; t += 7) {
    ctx.fillText(`${t}d`, mapX(t) - 6, H - 10);
  }
}

/* ── Viscosity ────────────────────────────────────────────────────────────── */
const hct = reactive({ hematocritPct: 46, fibrinogenGdl: 3.0 });
const visc = computed(() => quemadaViscosity({ ...hct, shear: 'low' }));
const viscHigh = computed(() => quemadaViscosity({ ...hct, shear: 'high' }));
const viscCanvas = ref(null);

function drawViscosity() {
  const cv = viscCanvas.value;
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

  const pad = { l: 44, r: 14, t: 16, b: 28 };
  const mapX = (h) => pad.l + ((h - 30) / 35) * (W - pad.l - pad.r); // 30–65%
  const etaMax = 12;
  const mapY = (e) => H - pad.b - (Math.min(e, etaMax) / etaMax) * (H - pad.t - pad.b);

  // danger zone 52+
  ctx.fillStyle = 'rgba(244,63,94,0.12)';
  ctx.fillRect(mapX(52), pad.t, W - pad.r - mapX(52), H - pad.t - pad.b);
  ctx.fillStyle = 'rgba(245,158,11,0.10)';
  ctx.fillRect(mapX(50), pad.t, mapX(52) - mapX(50), H - pad.t - pad.b);
  ctx.fillStyle = '#fb7185';
  ctx.font = 'bold 9px sans-serif';
  ctx.fillText('Hct > 54% HYPERVISCOSITY', mapX(54), pad.t + 12);

  for (const [shear, color] of [['low', '#f97316'], ['high', '#06b6d4']]) {
    ctx.beginPath();
    for (let h = 30; h <= 65; h += 0.5) {
      const r = quemadaViscosity({ hematocritPct: h, fibrinogenGdl: hct.fibrinogenGdl, shear });
      const x = mapX(h);
      const y = mapY(r.etaBloodCp);
      if (h === 30) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }

  // current point
  const x = mapX(hct.hematocritPct);
  ctx.strokeStyle = '#e2e8f0';
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(x, pad.t);
  ctx.lineTo(x, H - pad.b);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(x, mapY(visc.value.etaBloodCp), 5.5, 0, Math.PI * 2);
  ctx.fillStyle = visc.value.flag ? '#f43f5e' : '#14b8a6';
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = dark ? '#94a3b8' : '#475569';
  ctx.font = '9px monospace';
  for (let h = 30; h <= 65; h += 5) ctx.fillText(`${h}%`, mapX(h) - 8, H - 10);
  for (let e = 0; e <= etaMax; e += 3) ctx.fillText(`${e}`, 20, mapY(e) + 3);
  ctx.font = '10px sans-serif';
  ctx.fillText('🟥 low shear (Quemada)   🟦 high shear', pad.l + 4, pad.t + 12);
}

/* ── FFM sarcopenia shield ────────────────────────────────────────────────── */
const ffm = reactive({
  currentWeightKg: 92,
  heightCm: 170,
  sex: 'female',
  weeklyLossRateKg: 0.6,
  proteinPerKg: 1.8,
  resistanceSessionsPerWeek: 3,
});
const ffmPlan = computed(() => ffmPreservationPlan({ ...ffm }));

function saveProtocol() {
  const c = curve.value;
  const m = ss.value;
  // downsample curve for storage
  const step = Math.max(1, Math.floor(c.t.length / 400));
  const tArr = [];
  const cArr = [];
  for (let i = 0; i < c.t.length; i += step) {
    tArr.push(+c.t[i].toFixed(2));
    cArr.push(+c.c[i].toFixed(3));
  }
  vault.saveDepotProtocol({
    formulationId: cfg.formulationId,
    label: formulation.value.label,
    doseMg: cfg.doseMg,
    intervalDays: cfg.intervalDays,
    horizonDays: cfg.horizonDays,
    ss: { cmaxSs: m.cmaxSs, cminSs: m.cminSs, cavgSs: m.cavgSs, ptfPct: m.ptfPct, t90ssDays: m.t90ssDays },
    curve: { t: tArr, c: cArr },
    viscosity: visc.value,
  }).then(() => haptic());
}

let resizeObs = null;
watch([curve, ss, compare, visc], () => nextTick(() => {
  drawPk();
  drawCompare();
  drawViscosity();
}), { deep: true });

onMounted(() => {
  nextTick(() => {
    drawPk();
    drawCompare();
    drawViscosity();
  });
  resizeObs = new ResizeObserver(() => {
    drawPk();
    drawCompare();
    drawViscosity();
  });
  if (pkCanvas.value) resizeObs.observe(pkCanvas.value);
});
onBeforeUnmount(() => resizeObs?.disconnect());
</script>

<template>
  <div>
    <div class="module-hero">
      <div class="hero-icon">💉</div>
      <div>
        <h2>Module 4 · Multi-Ester HRT/TRT & GLP-1 Depot Pharmacokinetics</h2>
        <p>
          Flip-flop depot superposition C(t) across 10 formulations and arbitrary τ intervals,
          steady-state Cmax/Cmin/PTF analytics, Quemada whole-blood viscosity erythrocytosis
          shield and the GLP-1 lean-mass sarcopenia preservation architect.
        </p>
      </div>
    </div>

    <div class="section-label">1-Tap Clinical PK Protocol Presets</div>
    <div class="preset-row">
      <button
        v-for="p in PK_PRESETS"
        :key="p.id"
        class="preset-btn"
        :class="{ active: activePreset === p.id }"
        @click="applyPreset(p)"
      >
        {{ p.icon }} {{ p.label }}
      </button>
    </div>

    <div class="card hoverable" style="margin-top: 14px">
      <div class="card-title"><span class="emoji">📈</span> Multi-Bolus Flip-Flop Superposition C(t)</div>
      <div class="grid-4">
        <div>
          <label>Formulation</label>
          <select v-model="cfg.formulationId" style="width: 100%; margin-top: 4px">
            <optgroup label="Estrogen HRT">
              <option v-for="f in FORMULATIONS.filter(x => x.family === 'estrogen')" :key="f.id" :value="f.id">{{ f.label }}</option>
            </optgroup>
            <optgroup label="Androgen TRT">
              <option v-for="f in FORMULATIONS.filter(x => x.family === 'androgen')" :key="f.id" :value="f.id">{{ f.label }}</option>
            </optgroup>
            <optgroup label="GLP-1 / GIP Incretins">
              <option v-for="f in FORMULATIONS.filter(x => x.family === 'incretin')" :key="f.id" :value="f.id">{{ f.label }}</option>
            </optgroup>
          </select>
        </div>
        <div>
          <label>Dose (mg)</label>
          <input v-model.number="cfg.doseMg" type="number" min="0.1" step="1" style="width: 100%; margin-top: 4px" />
        </div>
        <div>
          <label>Interval τ</label>
          <select v-model.number="cfg.intervalDays" style="width: 100%; margin-top: 4px">
            <option v-for="i in INTERVAL_OPTIONS" :key="i.id" :value="i.days">{{ i.label }}</option>
          </select>
        </div>
        <div>
          <label>Horizon (days)</label>
          <input v-model.number="cfg.horizonDays" type="number" min="14" max="365" step="7" style="width: 100%; margin-top: 4px" />
        </div>
      </div>

      <div class="grid-4" style="margin-top: 12px">
        <div class="metric bad">
          <div class="metric-label">Steady-State Cmax</div>
          <div class="metric-value">{{ ss.cmaxSs.toFixed(2) }}<span class="unit">u</span></div>
        </div>
        <div class="metric info">
          <div class="metric-label">Steady-State Cmin</div>
          <div class="metric-value">{{ ss.cminSs.toFixed(2) }}<span class="unit">u</span></div>
        </div>
        <div class="metric" :class="ss.ptfPct > 120 ? 'warn' : 'ok'">
          <div class="metric-label">Peak-Trough PTF</div>
          <div class="metric-value">{{ ss.ptfPct.toFixed(1) }}<span class="unit">%</span></div>
        </div>
        <div class="metric violet">
          <div class="metric-label">t90% SS (3.32×t½abs)</div>
          <div class="metric-value">{{ ss.t90ssDays.toFixed(1) }}<span class="unit">days</span></div>
        </div>
      </div>

      <canvas ref="pkCanvas" class="scope-canvas tall" style="margin-top: 12px"></canvas>
      <div class="scope-legend">
        <span><span class="dot" style="background: #f97316"></span>Androgen/Estrogen depot curve</span>
        <span><span class="dot" style="background: #a855f7"></span>Incretin curve</span>
        <span><span class="dot" style="background: #f43f5e"></span>Cmax,ss</span>
        <span><span class="dot" style="background: #22d3ee"></span>Cmin,ss</span>
        <span><span class="dot" style="background: #8b5cf6"></span>Final dosing interval</span>
      </div>

      <div class="pill-note" style="margin-top: 10px">
        C(t) = Σ<sub>m=0..⌊t/τ⌋</sub> F·D<sub>m</sub>·f_ester·k<sub>a</sub> /
        (V<sub>d</sub>(k<sub>a</sub>−k<sub>e</sub>)) · (e<sup>−k<sub>e</sub>(t−mτ)</sup> − e<sup>−k<sub>a</sub>(t−mτ)</sup>)
        + C<sub>endogenous</sub> · k<sub>e</sub>=ln2/t½<sub>elim</sub>,
        k<sub>a</sub>=ln2/t½<sub>abs</sub> (flip-flop: absorption rate-limiting) ·
        t½<sub>abs</sub>={{ formulation.tHalfAbsDays }} d, f_ester={{ formulation.esterFactor }},
        F={{ formulation.bioavailability }}, V<sub>d</sub>{{ props.role !== 'patient' ? `=${formulation.vdL} L (override unlocked)` : ' locked' }}.
      </div>

      <div class="row" style="margin-top: 10px">
        <button class="icon-btn accent" @click="saveProtocol">💾 Save Protocol to Vault</button>
      </div>
    </div>

    <!-- Micro-dosing comparison -->
    <div class="card hoverable" style="margin-top: 14px" v-if="compare.length">
      <div class="card-title">
        <span class="emoji">⚖️</span> Micro-Dosing Protocol Showdown — Q14D vs Q7D vs Q3.5D
        <span class="grow"></span>
        <span class="chip" :class="ptfReduction > 50 ? 'ok' : 'info'">
          PTF ↓ {{ ptfReduction.toFixed(0) }}%
        </span>
      </div>
      <canvas ref="compareCanvas" class="scope-canvas"></canvas>
      <div class="grid-3" style="margin-top: 10px">
        <div v-for="r in compare" :key="r.label" class="metric" :class="r.label.includes('Q3.5') ? 'ok' : 'warn'">
          <div class="metric-label">{{ r.label }} · {{ r.doseMg.toFixed(1) }} mg</div>
          <div class="metric-value" style="font-size: 17px">
            PTF {{ r.ss.ptfPct.toFixed(0) }}<span class="unit">%</span>
          </div>
          <div class="muted" style="font-size: 10.5px">
            Cmax {{ r.ss.cmaxSs.toFixed(1) }} · Cmin {{ r.ss.cminSs.toFixed(1) }}
            <template v-if="r.ptfReductionVsFirst != null && r.ptfReductionVsFirst > 0">
              · −{{ r.ptfReductionVsFirst.toFixed(0)}}% vs Q14D
            </template>
          </div>
        </div>
      </div>
      <div class="alert ok">
        💪 Splitting a 140 mg Q14D Testosterone Cypionate injection into 35 mg Q3.5D cuts
        supraphysiological peak spikes and trough crashes by
        <strong>&gt;{{ Math.max(0, ptfReduction - 5).toFixed(0) }}%</strong> while keeping the same
        weekly exposure (AUC identical, fluctuation minimized) — aromatase spikes and mood
        rollercoasters avoided.
      </div>
    </div>

    <!-- Viscosity + FFM -->
    <div class="grid-2" style="margin-top: 14px">
      <div class="card hoverable">
        <div class="card-title"><span class="emoji">🩸</span> Erythrocytosis — Quemada Whole-Blood Viscosity</div>
        <div class="slider-row">
          <span class="slider-label">Hematocrit (%)</span>
          <input v-model.number="hct.hematocritPct" type="range" min="30" max="65" step="0.5" />
          <span class="slider-val">{{ hct.hematocritPct }}%</span>
        </div>
        <div class="slider-row">
          <span class="slider-label">Fibrinogen (g/dL)</span>
          <input v-model.number="hct.fibrinogenGdl" type="range" min="1.5" max="7" step="0.1" />
          <span class="slider-val">{{ hct.fibrinogenGdl }}</span>
        </div>
        <canvas ref="viscCanvas" class="scope-canvas short" style="margin-top: 8px"></canvas>
        <div class="grid-3" style="margin-top: 10px">
          <div class="metric" :class="visc.flag ? 'bad' : 'ok'">
            <div class="metric-label">η low-shear</div>
            <div class="metric-value">{{ visc.etaBloodCp }}<span class="unit">cP</span></div>
          </div>
          <div class="metric info">
            <div class="metric-label">η high-shear</div>
            <div class="metric-value">{{ viscHigh.etaBloodCp }}<span class="unit">cP</span></div>
          </div>
          <div class="metric" :class="visc.flag ? 'warn' : 'ok'">
            <div class="metric-label">Phlebotomy q</div>
            <div class="metric-value">{{ visc.phlebotomySessions }}<span class="unit">×500 mL</span></div>
          </div>
        </div>
        <div class="alert" :class="visc.flag ? 'bad' : 'ok'">
          <strong>{{ visc.risk }}</strong> — {{ visc.recommendation }}
        </div>
        <div class="muted" style="margin-top: 6px">
          η = η_plasma · (1 − k_Q·Hct/2)<sup>−2</sup>, k_Q = 1.03 + 0.027·Hct + 0.000283·Hct² ·
          Endocrine Society secondary polycythemia threshold Hct &gt; 54%.
        </div>
      </div>

      <div class="card hoverable">
        <div class="card-title"><span class="emoji">🥩</span> GLP-1 Lean-Mass Sarcopenia Shield</div>
        <div class="grid-2" style="gap: 9px">
          <div>
            <label>Weight (kg)</label>
            <input v-model.number="ffm.currentWeightKg" type="number" step="0.5" />
          </div>
          <div>
            <label>Height (cm)</label>
            <input v-model.number="ffm.heightCm" type="number" step="1" />
          </div>
          <div>
            <label>Sex</label>
            <select v-model="ffm.sex" style="width: 100%">
              <option value="female">Female</option>
              <option value="male">Male</option>
            </select>
          </div>
          <div>
            <label>Weekly loss (kg)</label>
            <input v-model.number="ffm.weeklyLossRateKg" type="number" step="0.1" />
          </div>
        </div>
        <div class="slider-row" style="margin-top: 10px">
          <span class="slider-label">Protein g/kg IBW</span>
          <input v-model.number="ffm.proteinPerKg" type="range" min="1.0" max="2.6" step="0.1" />
          <span class="slider-val">{{ ffm.proteinPerKg }}</span>
        </div>
        <div class="grid-3">
          <div class="metric info">
            <div class="metric-label">Protein Target</div>
            <div class="metric-value">{{ ffmPlan.proteinTargetG }}<span class="unit">g/day</span></div>
          </div>
          <div class="metric warn">
            <div class="metric-label">Lean loss / wk (no plan)</div>
            <div class="metric-value">{{ ffmPlan.leanLossWithoutStrategyKg }}<span class="unit">kg</span></div>
          </div>
          <div class="metric ok">
            <div class="metric-label">Lean loss / wk (plan)</div>
            <div class="metric-value">{{ ffmPlan.leanLossWithStrategyKg }}<span class="unit">kg</span></div>
          </div>
        </div>
        <div class="alert ok" style="margin-top: 10px">
          {{ ffmPlan.advice }}
        </div>
        <div class="muted" style="margin-top: 6px">
          IBW (Devine) {{ ffmPlan.ibw }} kg · BMI {{ ffmPlan.bmi }} · current FFM ≈
          {{ ffmPlan.currentFfmKg }} kg · target 1.6–2.2 g/kg IBW + {{ ffm.resistanceSessionsPerWeek }}×
          resistance/week to prevent 25–40% of weight loss as lean mass.
        </div>
      </div>
    </div>
  </div>
</template>
