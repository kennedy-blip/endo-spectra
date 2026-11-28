<script setup>
/**
 * TiradsDexaQuoteAuditor.vue — Module 5
 * ACR TI-RADS (TR1–TR5) nodule classifier & FNA gatekeeper, Payne corrected
 * calcium + PTH 4-quadrant map, DEXA T/Z-score + 10-year fracture risk,
 * and the endocrinology lab / biopsy / DEXA / GLP-1 quote auditor.
 */
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import {
  TIRADS_FEATURES,
  TIRADS_PRESETS,
  scoreTirads,
  PTH_PRESETS,
  parathyroidQuadrant,
  DEXA_PRESETS,
  classifyDexa,
  BILL_PRESETS,
  QUOTE_ITEMS,
  auditFullBill,
} from '../../engines/tiradsDexaAuditorEngine.js';

const props = defineProps({ role: { type: String, default: 'patient' } });

/* ── TI-RADS ──────────────────────────────────────────────────────────────── */
const activeTiradsPreset = ref('tr3');
const tiradsInput = reactive({ ...TIRADS_PRESETS[2].input });
const tirads = computed(() => scoreTirads({ ...tiradsInput }));

function applyTiradsPreset(p) {
  activeTiradsPreset.value = p.id;
  Object.assign(tiradsInput, p.input);
  haptic();
}

function haptic() {
  try { navigator.vibrate?.(18); } catch { /* noop */ }
}

const tiradsCanvas = ref(null);
function drawTiradsGauge() {
  const cv = tiradsCanvas.value;
  const r = tirads.value;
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

  // points bar 0–12
  const pad = { l: 24, r: 24, t: 40, b: 40 };
  const barW = W - pad.l - pad.r;
  const segs = [
    { from: 0, to: 0.5, color: '#14b8a6', id: 'TR1' },
    { from: 0.5, to: 2, color: '#06b6d4', id: 'TR2' },
    { from: 2, to: 3.2, color: '#f59e0b', id: 'TR3' },
    { from: 3.2, to: 6.2, color: '#f97316', id: 'TR4' },
    { from: 6.2, to: 9, color: '#ef4444', id: 'TR5' },
  ];
  const mapX = (p) => pad.l + (Math.min(p, 9) / 9) * barW;
  const barY = pad.t + 14;
  const barH = 34;
  for (const s of segs) {
    ctx.fillStyle = s.color + (dark ? 'cc' : 'dd');
    ctx.fillRect(mapX(s.from), barY, mapX(s.to) - mapX(s.from) - 2, barH);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText(s.id, mapX(s.from) + 6, barY + 21);
  }
  // needle
  const nx = mapX(r.totalPoints);
  ctx.beginPath();
  ctx.moveTo(nx, barY - 8);
  ctx.lineTo(nx - 8, barY - 20);
  ctx.lineTo(nx + 8, barY - 20);
  ctx.closePath();
  ctx.fillStyle = '#e2e8f0';
  ctx.fill();
  ctx.fillStyle = dark ? '#e2e8f0' : '#0f172a';
  ctx.font = 'bold 13px monospace';
  ctx.fillText(`${r.totalPoints} pts`, Math.min(nx + 12, W - 60), barY - 10);

  // size threshold markers
  ctx.font = '10px sans-serif';
  ctx.fillStyle = dark ? '#94a3b8' : '#475569';
  if (r.level.fnaMm != null) {
    ctx.fillText(`FNA ≥ ${r.level.fnaMm} mm · FU ≥ ${r.level.followupMm} mm`, pad.l, barY + barH + 18);
  } else {
    ctx.fillText('No FNA at any size', pad.l, barY + barH + 18);
  }
  ctx.fillText(`ROM ${r.romPct.toFixed(1)}%`, W - 90, barY + barH + 18);

  // component breakdown
  const compY = barY + barH + 34;
  let x = pad.l;
  for (const c of r.components) {
    const w = Math.max(46, (c.opt.points / Math.max(1, r.totalPoints)) * barW * 0.9);
    ctx.fillStyle = c.opt.points >= 3 ? '#ef4444' : c.opt.points >= 2 ? '#f97316' : c.opt.points >= 1 ? '#f59e0b' : '#334155';
    ctx.fillRect(x, compY, w - 3, 22);
    ctx.fillStyle = '#fff';
    ctx.font = '9px sans-serif';
    const short = c.opt.label.split(' ')[0];
    ctx.fillText(`${short} +${c.opt.points}`, x + 4, compY + 15);
    x += w;
    if (x > W - 60) break;
  }
}

/* ── PTH quadrant ─────────────────────────────────────────────────────────── */
const activePthPreset = ref('php');
const pthInput = reactive({ ...PTH_PRESETS[0].input });
const pthResult = computed(() => parathyroidQuadrant({ ...pthInput }));
const pthCanvas = ref(null);

function applyPthPreset(p) {
  activePthPreset.value = p.id;
  Object.assign(pthInput, p.input);
  haptic();
}

function drawPthQuadrant() {
  const cv = pthCanvas.value;
  const r = pthResult.value;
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

  const pad = { l: 46, r: 16, t: 16, b: 34 };
  // Ca 7.5–12.5 mg/dL, PTH 0–150 pg/mL (log-ish: sqrt scale)
  const mapX = (ca) => pad.l + ((ca - 7.5) / 5) * (W - pad.l - pad.r);
  const mapY = (pth) => H - pad.b - (Math.sqrt(Math.min(pth, 150) / 150)) * (H - pad.t - pad.b);

  // quadrant fills
  const midX = mapX(10.5);
  const midY = mapY(65);
  ctx.fillStyle = 'rgba(239,68,68,0.10)';
  ctx.fillRect(midX, pad.t, W - pad.r - midX, midY - pad.t); // Q1 high/high
  ctx.fillStyle = 'rgba(249,115,22,0.10)';
  ctx.fillRect(midX, midY, W - pad.r - midX, H - pad.b - midY); // Q2 high Ca low PTH
  ctx.fillStyle = 'rgba(245,158,11,0.10)';
  ctx.fillRect(pad.l, pad.t, midX - pad.l, midY - pad.t); // Q3 low Ca high PTH
  ctx.fillStyle = 'rgba(139,92,246,0.10)';
  ctx.fillRect(pad.l, midY, midX - pad.l, H - pad.b - midY); // Q4 low/low

  // crosshair
  ctx.strokeStyle = dark ? 'rgba(226,232,240,0.35)' : 'rgba(15,23,42,0.35)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(midX, pad.t); ctx.lineTo(midX, H - pad.b);
  ctx.moveTo(pad.l, midY); ctx.lineTo(W - pad.r, midY);
  ctx.stroke();
  ctx.setLineDash([]);

  // labels
  ctx.font = 'bold 10px sans-serif';
  ctx.fillStyle = '#f87171';
  ctx.fillText('Q1 · Primary HPT', midX + 6, pad.t + 14);
  ctx.fillStyle = '#fb923c';
  ctx.fillText('Q2 · PTH-indep hyperCa', midX + 6, H - pad.b - 8);
  ctx.fillStyle = '#fbbf24';
  ctx.fillText('Q3 · Secondary HPT / Vit-D', pad.l + 6, pad.t + 14);
  ctx.fillStyle = '#a78bfa';
  ctx.fillText('Q4 · Hypoparathyroidism', pad.l + 6, H - pad.b - 8);

  // axes
  ctx.fillStyle = dark ? '#94a3b8' : '#475569';
  ctx.font = '9px monospace';
  for (let ca = 8; ca <= 12.5; ca += 0.5) ctx.fillText(ca.toFixed(1), mapX(ca) - 8, H - 12);
  for (const p of [0, 25, 65, 100, 150]) ctx.fillText(`${p}`, 14, mapY(p) + 3);
  ctx.font = '10px sans-serif';
  ctx.fillText('Corrected Ca²⁺ (mg/dL) →', pad.l, H - 2);
  ctx.save();
  ctx.translate(11, pad.t + 70);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('Intact PTH (pg/mL) →', 0, 0);
  ctx.restore();

  // patient dot
  const x = mapX(r.caCorr);
  const y = mapY(r.pth);
  ctx.beginPath();
  ctx.arc(x, y, 9, 0, Math.PI * 2);
  ctx.fillStyle = r.color + '55';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, 6, 0, Math.PI * 2);
  ctx.fillStyle = r.color;
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = dark ? '#e2e8f0' : '#0f172a';
  ctx.font = 'bold 10px monospace';
  ctx.fillText(`${r.caCorr} / ${r.pth}`, Math.min(x + 12, W - 70), y - 10);
}

/* ── DEXA ─────────────────────────────────────────────────────────────────── */
const activeDexaPreset = ref('normal');
const dexaInput = reactive({
  tScoreFemoralNeck: -0.6,
  tScoreLSpine: -0.4,
  zScore: -0.5,
  age: 58,
  sex: 'female',
  previousFracture: false,
  parentHipFracture: false,
  smoking: false,
  alcohol: false,
  glucocorticoidUse: false,
  rheumatoidArthritis: false,
  bmi: 24,
});
const dexa = computed(() => classifyDexa({ ...dexaInput }));

function applyDexaPreset(p) {
  activeDexaPreset.value = p.id;
  Object.assign(dexaInput, p.input, {
    previousFracture: p.input.previousFracture ?? false,
    parentHipFracture: p.input.parentHipFracture ?? false,
    smoking: p.input.smoking ?? false,
    alcohol: p.input.alcohol ?? false,
    glucocorticoidUse: p.input.glucocorticoidUse ?? false,
    rheumatoidArthritis: p.input.rheumatoidArthritis ?? false,
    bmi: p.input.bmi ?? 24,
  });
  haptic();
}

const dexaCanvas = ref(null);
function drawDexa() {
  const cv = dexaCanvas.value;
  const r = dexa.value;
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

  // T-score number line −4..+2
  const pad = { l: 30, r: 30, t: 46, b: 46 };
  const mapX = (t) => pad.l + ((t + 4) / 6) * (W - pad.l - pad.r);
  const zones = [
    { from: -4, to: -2.5, color: '#ef4444', label: 'Osteoporosis' },
    { from: -2.5, to: -1, color: '#f59e0b', label: 'Osteopenia' },
    { from: -1, to: 2, color: '#14b8a6', label: 'Normal' },
  ];
  const barY = pad.t;
  const barH = 40;
  for (const z of zones) {
    ctx.fillStyle = z.color + 'cc';
    ctx.fillRect(mapX(z.from), barY, mapX(z.to) - mapX(z.from) - 2, barH);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText(z.label, mapX(z.from) + 8, barY + 24);
  }
  // FN and LS markers
  for (const [t, lbl, dy] of [[dexaInput.tScoreFemoralNeck, 'Femoral neck', -14], [dexaInput.tScoreLSpine, 'L1–L4 spine', 60]]) {
    const x = mapX(t);
    ctx.strokeStyle = dark ? '#e2e8f0' : '#0f172a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, barY - 6);
    ctx.lineTo(x, barY + barH + 6);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, dy < 0 ? barY - 10 : barY + barH + 10, 5, 0, Math.PI * 2);
    ctx.fillStyle = dy < 0 ? '#22d3ee' : '#a78bfa';
    ctx.fill();
    ctx.fillStyle = dark ? '#e2e8f0' : '#0f172a';
    ctx.font = 'bold 10px monospace';
    ctx.fillText(`${lbl} ${t.toFixed(1)}`, Math.min(Math.max(x - 30, 4), W - 120), dy < 0 ? barY - 18 : barY + barH + 26);
  }
  // scale ticks
  ctx.fillStyle = dark ? '#64748b' : '#475569';
  ctx.font = '9px monospace';
  for (let t = -4; t <= 2; t += 0.5) {
    ctx.fillText(t.toFixed(1), mapX(t) - 9, barY + barH + 14);
  }

  // fracture risk bars
  const frY = barY + barH + 56;
  ctx.font = '11px sans-serif';
  ctx.fillStyle = dark ? '#94a3b8' : '#475569';
  ctx.fillText('10-year Major Osteoporotic Fracture', pad.l, frY);
  ctx.fillText('10-year Hip Fracture', pad.l, frY + 44);
  for (const [i, pct] of [[0, r.mof10yPct], [1, r.hip10yPct]]) {
    const y = frY + 10 + i * 44;
    ctx.fillStyle = 'rgba(148,163,184,0.2)';
    ctx.fillRect(pad.l, y, W - pad.l - pad.r, 20);
    const w = Math.min(1, pct / 40) * (W - pad.l - pad.r);
    ctx.fillStyle = pct >= 20 || (i === 1 && pct >= 3) ? '#f43f5e' : pct >= 10 ? '#f59e0b' : '#14b8a6';
    ctx.fillRect(pad.l, y, w, 20);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(`${pct.toFixed(1)}%`, pad.l + 8, y + 14);
  }
}

/* ── Quote auditor ────────────────────────────────────────────────────────── */
const activeBillPreset = ref('hospital_ripoff');
const billLines = ref(BILL_PRESETS[0].lines.map((l) => ({ ...l })));
const bill = computed(() => auditFullBill(billLines.value));

function applyBillPreset(p) {
  activeBillPreset.value = p.id;
  billLines.value = p.lines.map((l) => ({ ...l }));
}

function addLine() {
  billLines.value.push({ itemId: QUOTE_ITEMS[1].id, quotedAmount: 100 });
}
function removeLine(i) {
  billLines.value.splice(i, 1);
}

function severityClass(s) {
  return s === 'critical' ? 'bad' : s === 'warn' ? 'warn' : 'ok';
}

let resizeObs = null;
watch([tirads, pthResult, dexa, bill], () => nextTick(() => {
  drawTiradsGauge();
  drawPthQuadrant();
  drawDexa();
}), { deep: true });

onMounted(() => {
  nextTick(() => {
    drawTiradsGauge();
    drawPthQuadrant();
    drawDexa();
  });
  resizeObs = new ResizeObserver(() => {
    drawTiradsGauge();
    drawPthQuadrant();
    drawDexa();
  });
  if (tiradsCanvas.value) resizeObs.observe(tiradsCanvas.value);
});
onBeforeUnmount(() => resizeObs?.disconnect());
</script>

<template>
  <div>
    <div class="module-hero">
      <div class="hero-icon">🏥</div>
      <div>
        <h2>Module 5 · ACR TI-RADS, Calcium/PTH, DEXA & Endocrine Quote Auditor</h2>
        <p>
          Official ACR TI-RADS 5-feature scoring matrix with size-based FNA gatekeeping,
          Payne albumin-corrected calcium + PTH 4-quadrant parathyroid map, DEXA T/Z-score
          osteoporosis classifier with 10-year fracture probability, and a 6-item hospital
          bill auditor flagging 400–900% markups and unnecessary biopsies.
        </p>
      </div>
    </div>

    <!-- TI-RADS -->
    <div class="section-label">1-Tap ACR TI-RADS Nodule Presets</div>
    <div class="preset-row">
      <button
        v-for="p in TIRADS_PRESETS"
        :key="p.id"
        class="preset-btn"
        :class="{ active: activeTiradsPreset === p.id }"
        @click="applyTiradsPreset(p)"
      >
        {{ p.icon }} {{ p.label }}
      </button>
    </div>

    <div class="card hoverable" style="margin-top: 12px">
      <div class="card-title"><span class="emoji">🔬</span> ACR TI-RADS Scoring Matrix & FNA Gatekeeper</div>
      <div class="grid-3">
        <div v-for="(cat, key) in TIRADS_FEATURES" :key="key">
          <label>{{ cat.label }}</label>
          <select v-model="tiradsInput[key]" style="width: 100%; margin-top: 4px">
            <option v-for="o in cat.options" :key="o.id" :value="o.id">
              {{ o.label }} (+{{ o.points }})
            </option>
          </select>
        </div>
        <div>
          <label>Max diameter (mm)</label>
          <input v-model.number="tiradsInput.sizeMm" type="number" min="2" max="60" style="width: 100%; margin-top: 4px" />
        </div>
      </div>

      <canvas ref="tiradsCanvas" class="scope-canvas short" style="margin-top: 12px"></canvas>

      <div class="grid-4" style="margin-top: 10px">
        <div class="metric" :class="tirads.level.id === 'TR1' || tirads.level.id === 'TR2' ? 'ok' : tirads.level.id === 'TR5' ? 'bad' : 'warn'">
          <div class="metric-label">Classification</div>
          <div class="metric-value" style="font-size: 19px">
            {{ tirads.level.id }}<span class="unit">{{ tirads.level.label }}</span>
          </div>
        </div>
        <div class="metric info">
          <div class="metric-label">Points</div>
          <div class="metric-value">{{ tirads.totalPoints }}</div>
        </div>
        <div class="metric" :class="tirads.romPct >= 20 ? 'bad' : tirads.romPct >= 5 ? 'warn' : 'ok'">
          <div class="metric-label">ROM (Tessier)</div>
          <div class="metric-value">{{ tirads.romPct.toFixed(1) }}<span class="unit">%</span></div>
        </div>
        <div class="metric" :class="tirads.fnaRecommended ? 'bad' : 'ok'">
          <div class="metric-label">FNA Decision</div>
          <div class="metric-value" style="font-size: 15px">
            {{ tirads.fnaRecommended ? 'BIOPSY' : tirads.followupRecommended ? 'FOLLOW-UP' : 'SURVEILL' }}
          </div>
        </div>
      </div>

      <div class="alert" :class="tirads.fnaRecommended ? 'bad' : tirads.followupRecommended ? 'warn' : 'ok'">
        <strong>{{ tirads.decision }}</strong>
        <template v-if="tirads.unnecessaryBiopsyRisk"> — {{ tirads.unnecessaryBiopsyRisk }}</template>
      </div>
      <div class="pill-note" style="margin-top: 8px">
        TR1 0 pts · TR2 1–2 · TR3 3 (FNA ≥ 25 mm, FU ≥ 15) · TR4 4–6 (FNA ≥ 15, FU ≥ 10) ·
        TR5 ≥ 7 (FNA ≥ 10, FU ≥ 5) — composition/echogenicity/shape/margin/foci points summed live.
      </div>
    </div>

    <!-- PTH + DEXA -->
    <div class="grid-2" style="margin-top: 14px">
      <div class="card hoverable">
        <div class="card-title"><span class="emoji">🦴</span> Payne Ca²⁺ + PTH 4-Quadrant Map</div>
        <div class="preset-row" style="margin-bottom: 10px">
          <button
            v-for="p in PTH_PRESETS"
            :key="p.id"
            class="preset-btn"
            :class="{ active: activePthPreset === p.id }"
            @click="applyPthPreset(p)"
          >
            {{ p.icon }} {{ p.id }}
          </button>
        </div>
        <div class="grid-2" style="gap: 9px">
          <div>
            <label>Ca measured (mg/dL)</label>
            <input v-model.number="pthInput.calciumMgdl" type="number" step="0.1" />
          </div>
          <div>
            <label>Albumin (g/dL)</label>
            <input v-model.number="pthInput.albuminGdl" type="number" step="0.1" />
          </div>
          <div>
            <label>Intact PTH (pg/mL)</label>
            <input v-model.number="pthInput.pthPgml" type="number" step="1" />
          </div>
          <div>
            <label>25(OH)D (ng/mL)</label>
            <input v-model.number="pthInput.vitaminDNgml" type="number" step="1" />
          </div>
        </div>
        <canvas ref="pthCanvas" class="scope-canvas" style="margin-top: 10px"></canvas>
        <div class="grid-3" style="margin-top: 10px">
          <div class="metric info">
            <div class="metric-label">Payne-corrected Ca</div>
            <div class="metric-value">{{ pthResult.caCorr }}<span class="unit">mg/dL</span></div>
          </div>
          <div class="metric" :class="pthResult.hypercalcemia ? 'bad' : 'ok'">
            <div class="metric-label">Hypercalcemia</div>
            <div class="metric-value" style="font-size: 15px">{{ pthResult.hypercalcemia ? 'YES' : 'No' }}</div>
          </div>
          <div class="metric violet">
            <div class="metric-label">Quadrant</div>
            <div class="metric-value" style="font-size: 13px">{{ pthResult.quadrant.split(' ')[0] }}</div>
          </div>
        </div>
        <div class="alert" :class="pthResult.hyperparathyroid ? 'bad' : pthResult.color === '#f59e0b' ? 'warn' : 'info'">
          <strong>{{ pthResult.diagnosis }}</strong>
          <div v-for="(n, i) in pthResult.notes" :key="i" style="margin-top: 4px">• {{ n }}</div>
        </div>
        <div class="muted" style="margin-top: 6px">
          Ca_corr = Ca_meas + 0.8 × (4.0 − Albumin) — Payne formula · thresholds: hyper ≥ 10.5,
          hypo &lt; 8.5, PTH high &gt; 65 pg/mL.
        </div>
      </div>

      <div class="card hoverable">
        <div class="card-title"><span class="emoji">📊</span> DEXA T/Z-Score & 10-Year Fracture Risk</div>
        <div class="preset-row" style="margin-bottom: 10px">
          <button
            v-for="p in DEXA_PRESETS"
            :key="p.id"
            class="preset-btn"
            :class="{ active: activeDexaPreset === p.id }"
            @click="applyDexaPreset(p)"
          >
            {{ p.icon }} {{ p.label.split(' ')[0] }}
          </button>
        </div>
        <div class="grid-2" style="gap: 9px">
          <div>
            <label>T-score femoral neck</label>
            <input v-model.number="dexaInput.tScoreFemoralNeck" type="number" step="0.1" />
          </div>
          <div>
            <label>T-score L1–L4</label>
            <input v-model.number="dexaInput.tScoreLSpine" type="number" step="0.1" />
          </div>
          <div>
            <label>Age</label>
            <input v-model.number="dexaInput.age" type="number" min="30" max="100" />
          </div>
          <div>
            <label>BMI</label>
            <input v-model.number="dexaInput.bmi" type="number" step="0.5" />
          </div>
          <div>
            <label>Z-score (optional)</label>
            <input v-model.number="dexaInput.zScore" type="number" step="0.1" />
          </div>
          <div>
            <label>Sex</label>
            <select v-model="dexaInput.sex" style="width: 100%">
              <option value="female">Female</option>
              <option value="male">Male</option>
            </select>
          </div>
        </div>
        <div class="row tight" style="margin-top: 9px">
          <label style="display: inline-flex; gap: 5px; text-transform: none; letter-spacing: 0">
            <input v-model="dexaInput.previousFracture" type="checkbox" style="width: auto" /> Prior fragility fx
          </label>
          <label style="display: inline-flex; gap: 5px; text-transform: none; letter-spacing: 0">
            <input v-model="dexaInput.parentHipFracture" type="checkbox" style="width: auto" /> Parent hip fx
          </label>
          <label style="display: inline-flex; gap: 5px; text-transform: none; letter-spacing: 0">
            <input v-model="dexaInput.smoking" type="checkbox" style="width: auto" /> Smoking
          </label>
          <label style="display: inline-flex; gap: 5px; text-transform: none; letter-spacing: 0">
            <input v-model="dexaInput.alcohol" type="checkbox" style="width: auto" /> Alcohol
          </label>
          <label style="display: inline-flex; gap: 5px; text-transform: none; letter-spacing: 0">
            <input v-model="dexaInput.glucocorticoidUse" type="checkbox" style="width: auto" /> Steroids
          </label>
          <label style="display: inline-flex; gap: 5px; text-transform: none; letter-spacing: 0">
            <input v-model="dexaInput.rheumatoidArthritis" type="checkbox" style="width: auto" /> RA
          </label>
        </div>
        <canvas ref="dexaCanvas" class="scope-canvas tall" style="margin-top: 10px"></canvas>
        <div class="alert" :class="dexa.category === 'Osteoporosis' ? 'bad' : dexa.category === 'Osteopenia' ? 'warn' : 'ok'">
          <strong>{{ dexa.category }}</strong> (worst T = {{ dexa.worstT }}) ·
          MOF 10-y {{ dexa.mof10yPct }}% · hip 10-y {{ dexa.hip10yPct }}% ·
          {{ dexa.treatNow ? '💊 pharmacotherapy NOW' : '🏃 lifestyle + re-eval' }}
          <div style="margin-top: 5px">{{ dexa.action }}</div>
        </div>
        <div v-if="dexa.zInterpretation" class="pill-note" style="margin-top: 8px">
          Z-score: {{ dexa.zInterpretation }}
        </div>
      </div>
    </div>

    <!-- Quote auditor -->
    <div class="section-label">Endocrinology Quote Auditor — Lab / FNA / DEXA / GLP-1 / HRT</div>
    <div class="preset-row">
      <button
        v-for="p in BILL_PRESETS"
        :key="p.id"
        class="preset-btn"
        :class="{ active: activeBillPreset === p.id }"
        @click="applyBillPreset(p)"
      >
        {{ p.icon }} {{ p.label }}
      </button>
    </div>

    <div class="card hoverable" style="margin-top: 12px">
      <div class="card-title"><span class="emoji">🧾</span> Itemized Bill Audit</div>
      <div class="table-scroll" style="max-height: 320px">
        <table class="data-table">
          <thead>
            <tr>
              <th>Item (CPT)</th>
              <th>Quoted $</th>
              <th>Fair cash $</th>
              <th>Hospital ref $</th>
              <th>Markup</th>
              <th>Verdict</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(line, i) in billLines" :key="i">
              <td style="max-width: 260px">
                <select v-model="line.itemId" style="width: 100%; font-size: 11px">
                  <option v-for="item in QUOTE_ITEMS" :key="item.id" :value="item.id">
                    {{ item.label }} ({{ item.cpt }})
                  </option>
                </select>
              </td>
              <td><input v-model.number="line.quotedAmount" type="number" min="0" step="10" style="width: 92px" /></td>
              <td class="mono">
                {{ (QUOTE_ITEMS.find(q => q.id === line.itemId)?.fairCash ?? 0).toLocaleString() }}
              </td>
              <td class="mono">
                {{ (QUOTE_ITEMS.find(q => q.id === line.itemId)?.hospitalBilled ?? 0).toLocaleString() }}
              </td>
              <td class="mono" style="color: var(--accent-amber)">
                +{{ (() => {
                  const item = QUOTE_ITEMS.find(q => q.id === line.itemId);
                  if (!item || !item.fairCash) return 0;
                  return Math.round(((line.quotedAmount - item.fairCash) / item.fairCash) * 100);
                })() }}%
              </td>
              <td>
                <span class="chip" :class="severityClass(bill.results[i]?.severity)">
                  {{ (bill.results[i]?.severity ?? 'ok').toUpperCase() }}
                </span>
              </td>
              <td><button class="seg-btn" @click="removeLine(i)">✕</button></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="row" style="margin-top: 9px">
        <button class="seg-btn" @click="addLine">+ Line item</button>
      </div>

      <div class="grid-4" style="margin-top: 12px">
        <div class="metric bad">
          <div class="metric-label">Total Quoted</div>
          <div class="metric-value" style="font-size: 18px">${{ bill.totalQuoted.toLocaleString() }}</div>
        </div>
        <div class="metric ok">
          <div class="metric-label">Fair Cash Total</div>
          <div class="metric-value" style="font-size: 18px">${{ bill.totalFair.toLocaleString() }}</div>
        </div>
        <div class="metric warn">
          <div class="metric-label">Potential Savings</div>
          <div class="metric-value" style="font-size: 18px">${{ bill.totalSavings.toLocaleString() }}</div>
        </div>
        <div class="metric info">
          <div class="metric-label">Avg Markup</div>
          <div class="metric-value">{{ bill.avgMarkupPct }}<span class="unit">%</span></div>
        </div>
      </div>

      <div class="alert" :class="bill.criticalCount > 0 ? 'bad' : bill.warnCount > 0 ? 'warn' : 'ok'">
        <strong>{{ bill.headline }}</strong>
        <span v-if="bill.criticalCount"> · {{ bill.criticalCount }} critical overcharge(s),</span>
        <span v-if="bill.warnCount"> {{ bill.warnCount }} marked-up line(s).</span>
      </div>

      <div v-if="bill.actionItems.length" class="stack" style="margin-top: 8px">
        <div v-for="(a, i) in bill.actionItems" :key="i" class="pill-note">⚡ {{ a }}</div>
      </div>

      <div class="pill-note" style="margin-top: 10px">
        🔎 Auditor flags: hospital outpatient 400–900% lab/biopsy markups · unnecessary TI-RADS FNA
        on sub-threshold nodules · bundled “hormone clinic membership” overcharges vs generic
        pharmacy ($10–30/mo) · Afirma/ThyroSeq only after Bethesda III/IV cytology ·
        cash-pay GLP-1 manufacturer coupons vs $1,349 list.
        <template v-if="props.role !== 'patient'">
          <br />🩺 Regional Medicare CPT fee-schedule multipliers unlocked (Pro MD).
        </template>
      </div>
    </div>
  </div>
</template>
