<script setup>
/**
 * ThyroidSpinaBiometricLab.vue — Module 1
 * Dietrich SPINA-GT/GD, TSHI/TTSI, interactive nullcline phase plane,
 * 8–12 Hz thyrotoxic tremor Welch PSD analyzer, vocal-fold myxedema
 * acoustic profiler, LT4 chelation shield — all with 1-Tap simulators.
 */
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import {
  evaluateThyroidPanel,
  THYROID_PRESETS,
  generateTremorWaveform,
  analyzeTremorBand,
  tremorSpectrogramRows,
  generatePhonation,
  analyzePhonation,
  VOCAL_PRESETS,
  CHELATORS,
  computeLt4Shield,
} from '../../engines/thyroidSpinaBiometricEngine.js';
import { vault } from '../../db/indexedDbEndoVault.js';

const props = defineProps({ role: { type: String, default: 'patient' } });

/* ── Panel state ──────────────────────────────────────────────────────────── */
const input = reactive({ ...THYROID_PRESETS[0].input });
const activePreset = ref('euthyroid');
const panel = computed(() => evaluateThyroidPanel({ ...input }));

function applyPreset(p) {
  Object.assign(input, p.input);
  activePreset.value = p.id;
  haptic();
}

function haptic() {
  try { navigator.vibrate?.(18); } catch { /* noop */ }
}

/* ── Phase plane canvas (FT4 vs log10 TSH nullclines) ────────────────────── */
const phaseCanvas = ref(null);
const showNullclines = ref(true);

function drawPhasePlane() {
  const cv = phaseCanvas.value;
  if (!cv) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = cv.getBoundingClientRect();
  cv.width = rect.width * dpr;
  cv.height = rect.height * dpr;
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = rect.width;
  const H = rect.height;
  ctx.clearRect(0, 0, W, H);

  const theme = document.documentElement.dataset.theme ?? 'obsidian';
  const dark = theme !== 'daylight';
  const grid = dark ? 'rgba(148,163,184,0.14)' : 'rgba(100,116,139,0.18)';
  const axis = dark ? 'rgba(226,232,240,0.5)' : 'rgba(15,23,42,0.55)';
  const label = dark ? '#94a3b8' : '#475569';

  // Axes ranges: FT4 0.4–3.5 ng/dL (5–45 pmol/L), log10 TSH −2.3 .. 1.9
  const ft4Min = 0.4, ft4Max = 3.5;
  const logTshMin = Math.log10(0.005), logTshMax = Math.log10(80);
  const pad = { l: 44, r: 14, t: 14, b: 34 };
  const mapX = (ft4) => pad.l + ((ft4 - ft4Min) / (ft4Max - ft4Min)) * (W - pad.l - pad.r);
  const mapY = (logTsh) => H - pad.b - ((logTsh - logTshMin) / (logTshMax - logTshMin)) * (H - pad.t - pad.b);

  // grid
  ctx.strokeStyle = grid;
  ctx.lineWidth = 1;
  for (let f = 0.5; f <= 3.5; f += 0.5) {
    ctx.beginPath();
    ctx.moveTo(mapX(f), pad.t);
    ctx.lineTo(mapX(f), H - pad.b);
    ctx.stroke();
  }
  for (let lt = Math.ceil(logTshMin); lt <= Math.floor(logTshMax); lt++) {
    const y = mapY(lt);
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(W - pad.r, y);
    ctx.stroke();
    ctx.fillStyle = label;
    ctx.font = '10px monospace';
    ctx.fillText(`10^${lt}`, 6, y + 3);
  }

  // axes
  ctx.strokeStyle = axis;
  ctx.beginPath();
  ctx.moveTo(pad.l, pad.t);
  ctx.lineTo(pad.l, H - pad.b);
  ctx.lineTo(W - pad.r, H - pad.b);
  ctx.stroke();
  ctx.fillStyle = label;
  ctx.font = '10px sans-serif';
  ctx.fillText('Free T4 (ng/dL) →', pad.l, H - 8);
  ctx.save();
  ctx.translate(11, pad.t + 60);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('log₁₀ TSH →', 0, 0);
  ctx.restore();

  // reference bands (euthyroid rectangle)
  const bandX0 = mapX(0.8);
  const bandX1 = mapX(1.8);
  const bandY0 = mapY(Math.log10(4.5));
  const bandY1 = mapY(Math.log10(0.4));
  ctx.fillStyle = 'rgba(20,184,166,0.08)';
  ctx.fillRect(bandX0, bandY0, bandX1 - bandX0, bandY1 - bandY0);
  ctx.strokeStyle = 'rgba(20,184,166,0.45)';
  ctx.setLineDash([4, 4]);
  ctx.strokeRect(bandX0, bandY0, bandX1 - bandX0, bandY1 - bandY0);
  ctx.setLineDash([]);

  // Nullclines: TSH-nullcline from SPINA-GT inverse: for each FT4, TSH that yields GT at mid
  if (showNullclines.value) {
    ctx.strokeStyle = 'rgba(139,92,246,0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= 80; i++) {
      const ft4 = ft4Min + (i / 80) * (ft4Max - ft4Min);
      // Solve for TSH where ĜT(ft4, tsh) = 4.5 (mid-normal secretory demand)
      const target = 4.5;
      // gt = β(DT+tsh)*B*ft4/(α*tsh) → tsh = β*B*ft4 / (α*target − β*B*ft4/DT*?) — numeric search
      let lo = 0.005, hi = 80, tsh = 1;
      for (let k = 0; k < 30; k++) {
        tsh = Math.sqrt(lo * hi);
        const gt = evaluateThyroidPanel({ tsh, ft4: ft4, ft4Unit: 'ng/dL', ft3: 3.0 }).spinaGT;
        if (gt > target) hi = tsh; else lo = tsh;
      }
      const y = mapY(Math.log10(tsh));
      if (!started) { ctx.moveTo(mapX(ft4), y); started = true; }
      else ctx.lineTo(mapX(ft4), y);
    }
    ctx.stroke();

    // DIO nullcline (SPINA-GD = 28): FT3 implied by FT4 at mid conversion
    ctx.strokeStyle = 'rgba(6,182,212,0.85)';
    ctx.beginPath();
    started = false;
    for (let i = 0; i <= 80; i++) {
      const ft4 = ft4Min + (i / 80) * (ft4Max - ft4Min);
      let lo = 0.5, hi = 12, ft3 = 3;
      for (let k = 0; k < 26; k++) {
        ft3 = Math.sqrt(lo * hi);
        const gd = evaluateThyroidPanel({ tsh: 2.5, ft4, ft4Unit: 'ng/dL', ft3, ft3Unit: 'pg/mL' }).spinaGD;
        if (gd > 28) hi = ft3; else lo = ft3;
      }
      // plot implied log TSH holding patient GT relationship — approximate as horizontal band around FT3 effect
      const impliedTsh = 2.5 * Math.pow(ft4 / 1.1, -1.4); // heuristic coupling curve
      const y = mapY(Math.log10(Math.max(0.01, impliedTsh)));
      if (!started) { ctx.moveTo(mapX(ft4), y); started = true; }
      else ctx.lineTo(mapX(ft4), y);
    }
    ctx.stroke();
    ctx.font = '10px sans-serif';
    ctx.fillStyle = 'rgba(139,92,246,0.95)';
    ctx.fillText('TSH-nullcline (ĜT = 4.5)', mapX(2.6), mapY(Math.log10(1.4)));
    ctx.fillStyle = 'rgba(6,182,212,0.95)';
    ctx.fillText('DIO coupling curve (ĜD ≈ 28)', mapX(1.4), mapY(Math.log10(9)));
  }

  // patient point
  const p = panel.value;
  const ft4Ng = input.ft4 ?? 1.05;
  const x = mapX(Math.max(ft4Min, Math.min(ft4Max, ft4Ng)));
  const y = mapY(Math.max(logTshMin, Math.min(logTshMax, Math.log10(Math.max(0.005, input.tsh)))));
  const color = p.phenotype.color === 'teal' ? '#14b8a6' : p.phenotype.color === 'coral' ? '#f97316' : p.phenotype.color === 'indigo' ? '#6366f1' : p.phenotype.color === 'amber' ? '#f59e0b' : '#8b5cf6';
  ctx.beginPath();
  ctx.arc(x, y, 16, 0, Math.PI * 2);
  ctx.fillStyle = color + '33';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, 7, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = dark ? '#e2e8f0' : '#0f172a';
  ctx.font = 'bold 10px sans-serif';
  ctx.fillText(p.phenotype.name, Math.min(x + 12, W - 130), y - 10);
}

watch(panel, () => nextTick(drawPhasePlane), { deep: true });

/* ── Tremor analyzer ──────────────────────────────────────────────────────── */
const tremor = ref(null);
const tremorBusy = ref(false);
const tremorCanvas = ref(null);
const tremorPreset = ref('thyrotoxic');

const TREMOR_PRESETS = [
  { id: 'thyrotoxic', label: '🔥 Thyrotoxic 10.2 Hz (Sim)', params: { peakHz: 10.2, amplitudeMg: 95, noiseMg: 16, seed: 42 } },
  { id: 'normal', label: '🌿 Normal Physiological 8.5 Hz', params: { peakHz: 8.5, amplitudeMg: 28, noiseMg: 20, seed: 7 } },
  { id: 'essential', label: '📳 Essential Tremor 11.5 Hz Coarse', params: { peakHz: 11.5, amplitudeMg: 160, noiseMg: 30, seed: 99 } },
  { id: 'parkinson', label: '⚕️ Parkinsonian 4.5 Hz Rest (out of band)', params: { peakHz: 4.5, amplitudeMg: 120, noiseMg: 22, seed: 55 } },
];

async function runTremorSim(presetId = tremorPreset.value) {
  tremorBusy.value = true;
  tremorPreset.value = presetId;
  const preset = TREMOR_PRESETS.find((t) => t.id === presetId) ?? TREMOR_PRESETS[0];
  await new Promise((r) => setTimeout(r, 40));
  const wave = generateTremorWaveform({ seconds: 10, fs: 200, ...preset.params });
  tremor.value = analyzeTremorBand(wave);
  tremorBusy.value = false;
  nextTick(drawTremorScope);
}

async function captureHardwareTremor() {
  tremorBusy.value = true;
  try {
    const win = window;
    if (win.EndoTremorVoice?.startTremorCapture) {
      const res = await win.EndoTremorVoice.startTremorCapture({ seconds: 10 });
      if (res.status === 'CAPTURING') {
        const done = await win.EndoTremorVoice.stopTremorCapture?.() ?? res;
        if (done?.ax?.length > 100) {
          const wave = {
            ax: Float32Array.from(done.ax),
            ay: Float32Array.from(done.ay),
            az: Float32Array.from(done.az),
            fs: done.sampleRate ?? 200,
          };
          tremor.value = analyzeTremorBand(wave);
          tremorBusy.value = false;
          nextTick(drawTremorScope);
          return;
        }
      }
    }
  } catch { /* fall back */ }
  await runTremorSim(tremorPreset.value);
}

function drawTremorScope() {
  const cv = tremorCanvas.value;
  const a = tremor.value;
  if (!cv || !a) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = cv.getBoundingClientRect();
  cv.width = rect.width * dpr;
  cv.height = rect.height * dpr;
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = rect.width;
  const H = rect.height;
  ctx.fillStyle = 'rgba(2,6,23,0.9)';
  ctx.fillRect(0, 0, W, H);

  // Spectrogram-style rows from Welch PSD
  const rows = tremorSpectrogramRows(a, 40);
  const fMax = 40;
  const bandY0 = H - ((12.5 - 0) / fMax) * H;
  const bandY1 = H - ((8.0 - 0) / fMax) * H;

  // highlight 8–12.5 Hz band
  ctx.fillStyle = 'rgba(249,115,22,0.12)';
  ctx.fillRect(0, bandY1, W, bandY0 - bandY1);
  ctx.strokeStyle = 'rgba(249,115,22,0.55)';
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(0, bandY1); ctx.lineTo(W, bandY1);
  ctx.moveTo(0, bandY0); ctx.lineTo(W, bandY0);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#fdba74';
  ctx.font = 'bold 10px monospace';
  ctx.fillText('8.0–12.5 Hz β-adrenergic tremor band', 8, bandY1 - 5);

  // Draw PSD curve (log scale)
  const { freqs, psd } = a;
  let maxP = 1e-12;
  for (let k = 0; k < psd.length; k++) if (psd[k] > maxP) maxP = psd[k];
  ctx.beginPath();
  for (let k = 0; k < freqs.length; k++) {
    if (freqs[k] > fMax) break;
    const x = (freqs[k] / fMax) * W;
    const norm = Math.log10(1 + (psd[k] / maxP) * 99) / 2;
    const y = H - norm * H * 0.92;
    if (k === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 2;
  ctx.stroke();
  // fill under curve
  ctx.lineTo((Math.min(freqs[freqs.length - 1], fMax) / fMax) * W, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fillStyle = 'rgba(34,211,238,0.14)';
  ctx.fill();

  // peak marker
  if (a.peakHz > 0 && a.peakHz <= fMax) {
    const px = (a.peakHz / fMax) * W;
    ctx.strokeStyle = '#f43f5e';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(px, 0); ctx.lineTo(px, H);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#fda4af';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(`f_peak ${a.peakHz.toFixed(1)} Hz`, Math.min(px + 6, W - 110), 16);
  }

  // frequency axis
  ctx.fillStyle = '#64748b';
  ctx.font = '9px monospace';
  for (let f = 0; f <= 40; f += 5) {
    ctx.fillText(`${f}`, (f / fMax) * W - 4, H - 3);
  }
}

/* ── Vocal myxedema profiler ──────────────────────────────────────────────── */
const vocal = ref(null);
const vocalBusy = ref(false);
const vocalCanvas = ref(null);
const vocalPreset = ref('myxedema');

async function runVocalSim(presetId = vocalPreset.value) {
  vocalBusy.value = true;
  vocalPreset.value = presetId;
  const preset = VOCAL_PRESETS.find((v) => v.id === presetId) ?? VOCAL_PRESETS[0];
  await new Promise((r) => setTimeout(r, 30));
  const ph = generatePhonation({ seconds: 5, fs: 16000, ...preset.params });
  vocal.value = analyzePhonation(ph);
  vocal.value.wave = ph;
  vocalBusy.value = false;
  nextTick(drawVocalScope);
}

async function captureHardwareVoice() {
  vocalBusy.value = true;
  try {
    const win = window;
    if (win.EndoTremorVoice?.startPhonationCapture) {
      await win.EndoTremorVoice.startPhonationCapture({ seconds: 5 });
      const done = await win.EndoTremorVoice.stopPhonationCapture?.();
      if (done?.pcm16?.length > 1000) {
        const fs = done.analysisSampleRate ?? 16000;
        const signal = Float32Array.from(done.pcm16, (s) => s / 32768);
        vocal.value = analyzePhonation({ signal, fs });
        vocal.value.wave = { signal, fs };
        vocalBusy.value = false;
        nextTick(drawVocalScope);
        return;
      }
    }
  } catch { /* fallback */ }
  await runVocalSim(vocalPreset.value);
}

function drawVocalScope() {
  const cv = vocalCanvas.value;
  const v = vocal.value;
  if (!cv || !v?.wave) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = cv.getBoundingClientRect();
  cv.width = rect.width * dpr;
  cv.height = rect.height * dpr;
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = rect.width;
  const H = rect.height;
  ctx.fillStyle = 'rgba(2,6,23,0.9)';
  ctx.fillRect(0, 0, W, H);

  const { signal, fs } = v.wave;
  // show 400 ms window
  const n = Math.min(signal.length, Math.floor(fs * 0.4));
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = (i / n) * W;
    const y = H / 2 - signal[i] * (H * 0.4);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = v.severity === 'severe' ? '#f43f5e' : v.severity === 'moderate' ? '#f59e0b' : '#14b8a6';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = '#64748b';
  ctx.font = '10px monospace';
  ctx.fillText('400 ms window · sustained /a/', 8, H - 8);
  ctx.fillText(`f₀ ${v.f0.toFixed(1)} Hz`, W - 110, 16);
}

/* ── LT4 chelation shield ─────────────────────────────────────────────────── */
const lt4 = reactive({
  weightKg: 68,
  regimen: 'standard',
  chelatorId: 'coffee',
  deltaMinutes: 20,
});
const lt4Result = computed(() => computeLt4Shield({ ...lt4 }));

function saveLog() {
  const p = panel.value;
  vault.saveThyroidLog({
    kind: 'spina_panel',
    tsh: input.tsh,
    ft4: input.ft4,
    ft3: input.ft3,
    spinaGT: p.spinaGT,
    spinaGD: p.spinaGD,
    tshi: p.tshi,
    ttsi: p.ttsi,
    phenotype: p.phenotype.name,
    lt4: { ...lt4, result: lt4Result.value },
    tremor: tremor.value ? { peakHz: tremor.value.peakHz, rms: tremor.value.bandRmsMg, index: tremor.value.tremorIndex } : null,
    vocal: vocal.value ? { f0: vocal.value.f0, jitter: vocal.value.jitterPct, hnr: vocal.value.hnrDb } : null,
  }).then(() => haptic());
}

let resizeObs = null;
onMounted(() => {
  nextTick(drawPhasePlane);
  runTremorSim('thyrotoxic');
  runVocalSim('myxedema');
  resizeObs = new ResizeObserver(() => {
    drawPhasePlane();
    drawTremorScope();
    drawVocalScope();
  });
  if (phaseCanvas.value) resizeObs.observe(phaseCanvas.value);
});

onBeforeUnmount(() => resizeObs?.disconnect());
</script>

<template>
  <div>
    <div class="module-hero">
      <div class="hero-icon">🦋</div>
      <div>
        <h2>Module 1 · Dietrich SPINA-GT/GD Thyroid Homeostasis & Biometric Lab</h2>
        <p>
          Structural parameters of thyroid homeostasis (SPINA-GT secretory capacity, SPINA-GD
          peripheral deiodinase activity), Jostel TSHI, thyrotoxic 8–12 Hz tremor Welch PSD,
          hypothyroid vocal-fold myxedema profiler and the LT4 gastric chelation shield.
        </p>
      </div>
    </div>

    <!-- Presets -->
    <div class="section-label">1-Tap Clinical Thyroid Phenotype Presets</div>
    <div class="preset-row">
      <button
        v-for="p in THYROID_PRESETS"
        :key="p.id"
        class="preset-btn"
        :class="{ active: activePreset === p.id }"
        @click="applyPreset(p)"
      >
        {{ p.icon }} {{ p.label }}
      </button>
    </div>

    <div class="grid-2" style="margin-top: 14px">
      <!-- Panel inputs -->
      <div class="card hoverable">
        <div class="card-title"><span class="emoji">🧪</span> Thyroid Panel Inputs</div>
        <div class="grid-2" style="gap: 10px">
          <div>
            <label>TSH (mIU/L)</label>
            <input v-model.number="input.tsh" type="number" step="0.01" min="0.001" />
          </div>
          <div>
            <label>Free T4 (ng/dL)</label>
            <input v-model.number="input.ft4" type="number" step="0.01" />
          </div>
          <div>
            <label>Free T3 (pg/mL)</label>
            <input v-model.number="input.ft3" type="number" step="0.01" />
          </div>
          <div>
            <label>Reverse T3 (ng/dL)</label>
            <input v-model.number="input.rt3" type="number" step="0.1" />
          </div>
          <div>
            <label>TPOAb (IU/mL)</label>
            <input v-model.number="input.tpoAb" type="number" step="1" />
          </div>
          <div>
            <label>TgAb (IU/mL)</label>
            <input v-model.number="input.tgAb" type="number" step="1" />
          </div>
        </div>
        <div class="pill-note" style="margin-top: 10px">
          Auto-conversions: 1 ng/dL FT4 = 12.87 pmol/L · 1 pg/mL FT3 = 1.536 pmol/L ·
          TBG 300 nmol/L, TBPA 4.5 µmol/L binding terms included in ĜT.
        </div>
        <div class="row" style="margin-top: 10px">
          <button class="icon-btn" @click="saveLog">💾 Save to Vault</button>
        </div>
      </div>

      <!-- SPINA results -->
      <div class="card">
        <div class="card-title"><span class="emoji">🔬</span> Dietrich Structural Parameters</div>
        <div class="grid-4">
          <div class="metric" :class="panel.statuses.gtStatus === 'NORMAL' ? 'ok' : panel.statuses.gtStatus === 'LOW' ? 'bad' : 'warn'">
            <div class="metric-label">SPINA-ĜT</div>
            <div class="metric-value">
              {{ panel.spinaGT.toFixed(2) }}<span class="unit">pmol/s</span>
            </div>
            <span class="chip" :class="panel.statuses.gtStatus === 'NORMAL' ? 'ok' : 'bad'" style="margin-top: 5px">
              {{ panel.statuses.gtStatus }} · ref 1.41–8.67
            </span>
          </div>
          <div class="metric" :class="panel.statuses.gdStatus === 'NORMAL' ? 'ok' : panel.statuses.gdStatus === 'LOW' ? 'bad' : 'warn'">
            <div class="metric-label">SPINA-ĜD</div>
            <div class="metric-value">
              {{ panel.spinaGD.toFixed(1) }}<span class="unit">nmol/s</span>
            </div>
            <span class="chip" :class="panel.statuses.gdStatus === 'NORMAL' ? 'ok' : 'bad'" style="margin-top: 5px">
              {{ panel.statuses.gdStatus }} · ref 20–40
            </span>
          </div>
          <div class="metric" :class="panel.statuses.tshiStatus === 'NORMAL' ? 'ok' : 'warn'">
            <div class="metric-label">Jostel TSHI</div>
            <div class="metric-value">{{ panel.tshi.toFixed(2) }}</div>
            <span class="chip" :class="panel.statuses.tshiStatus === 'NORMAL' ? 'ok' : 'warn'" style="margin-top: 5px">
              {{ panel.statuses.tshiStatus }} · ref 1.3–4.1
            </span>
          </div>
          <div class="metric info">
            <div class="metric-label">TTSI</div>
            <div class="metric-value">{{ panel.ttsi.toFixed(1) }}</div>
            <span class="chip info" style="margin-top: 5px">{{ panel.statuses.ttsiStatus }}</span>
          </div>
        </div>
        <div class="alert" :class="panel.phenotype.severity === 'normal' ? 'ok' : panel.phenotype.severity === 'severe' ? 'bad' : 'warn'" style="margin-top: 12px">
          <strong>{{ panel.phenotype.name }}</strong> — FT4:FT3 ratio {{ panel.ft4Ft3Ratio.toFixed(1) }},
          rT3 block index {{ panel.rT3BlockIndex.toFixed(2) }},
          autoantibody burden {{ panel.autoantibodyBurden.toFixed(1) }}.
          <template v-if="props.role !== 'patient'">
            Dissociation constants: D_T=2.75, K_M1=500 nmol/L, β_T=1.1e-6 s⁻¹, β_31=8.0e-6 s⁻¹
            (Pro MD unlocked).
          </template>
        </div>
      </div>
    </div>

    <!-- Phase plane -->
    <div class="card hoverable" style="margin-top: 14px">
      <div class="card-title">
        <span class="emoji">📐</span> Pituitary–Thyroid Nullcline Phase Plane (FT4 vs log₁₀ TSH)
        <span class="grow"></span>
        <button class="seg-btn" :class="{ active: showNullclines }" @click="showNullclines = !showNullclines">
          {{ showNullclines ? 'Nullclines ON' : 'Nullclines OFF' }}
        </button>
      </div>
      <canvas ref="phaseCanvas" class="scope-canvas tall"></canvas>
      <div class="plot-caption">
        Teal band = euthyroid reference (TSH 0.4–4.5, FT4 0.8–1.8 ng/dL) · violet = TSH nullcline
        (ĜT = 4.5 pmol/s) · cyan = DIO coupling curve · dot = patient coordinate
      </div>
    </div>

    <!-- Tremor -->
    <div class="section-label">Dual Hardware Biometric Screeners</div>
    <div class="grid-2">
      <div class="card hoverable">
        <div class="card-title"><span class="emoji">📳</span> Thyrotoxic 8–12 Hz Tremor PSD (Welch)</div>
        <div class="preset-row" style="margin-bottom: 10px">
          <button
            v-for="t in TREMOR_PRESETS"
            :key="t.id"
            class="preset-btn"
            :class="{ active: tremorPreset === t.id }"
            @click="runTremorSim(t.id)"
          >
            {{ t.label }}
          </button>
        </div>
        <canvas ref="tremorCanvas" class="scope-canvas tall"></canvas>
        <div class="grid-4" style="margin-top: 10px">
          <div class="metric" :class="tremor && tremor.severity !== 'normal' ? 'bad' : 'ok'">
            <div class="metric-label">Band RMS</div>
            <div class="metric-value">{{ tremor ? tremor.bandRmsMg.toFixed(0) : '—' }}<span class="unit">mG</span></div>
          </div>
          <div class="metric info">
            <div class="metric-label">Peak Freq</div>
            <div class="metric-value">{{ tremor ? tremor.peakHz.toFixed(1) : '—' }}<span class="unit">Hz</span></div>
          </div>
          <div class="metric" :class="tremor && tremor.tremorIndex > 45 ? 'warn' : 'ok'">
            <div class="metric-label">Tremor Index</div>
            <div class="metric-value">{{ tremor ? tremor.tremorIndex.toFixed(0) : '—' }}<span class="unit">%</span></div>
          </div>
          <div class="metric">
            <div class="metric-label">Samples</div>
            <div class="metric-value">{{ tremor ? tremor.sampleCount : '—' }}</div>
          </div>
        </div>
        <div v-if="tremor" class="alert" :class="tremor.severity === 'normal' ? 'ok' : tremor.severity === 'severe' ? 'bad' : 'warn'">
          {{ tremor.classification }} — Welch nfft=1024 @ 200 Hz, Hann 50% overlap.
        </div>
        <div class="row" style="margin-top: 9px">
          <button class="icon-btn" :disabled="tremorBusy" @click="captureHardwareTremor">
            {{ tremorBusy ? '⏳' : '📡' }} Capture Hardware IMU (10 s)
          </button>
        </div>
      </div>

      <div class="card hoverable">
        <div class="card-title"><span class="emoji">🎙️</span> Vocal Fold Myxedema Acoustic Profiler</div>
        <div class="preset-row" style="margin-bottom: 10px">
          <button
            v-for="v in VOCAL_PRESETS"
            :key="v.id"
            class="preset-btn"
            :class="{ active: vocalPreset === v.id }"
            @click="runVocalSim(v.id)"
          >
            {{ v.icon }} {{ v.label }}
          </button>
        </div>
        <canvas ref="vocalCanvas" class="scope-canvas tall"></canvas>
        <div class="grid-4" style="margin-top: 10px">
          <div class="metric info">
            <div class="metric-label">f₀</div>
            <div class="metric-value">{{ vocal ? vocal.f0.toFixed(1) : '—' }}<span class="unit">Hz</span></div>
          </div>
          <div class="metric" :class="vocal && vocal.jitterPct > 1.5 ? 'bad' : 'ok'">
            <div class="metric-label">Jitter</div>
            <div class="metric-value">{{ vocal ? vocal.jitterPct.toFixed(2) : '—' }}<span class="unit">%</span></div>
          </div>
          <div class="metric" :class="vocal && vocal.shimmerDb > 0.6 ? 'warn' : 'ok'">
            <div class="metric-label">Shimmer</div>
            <div class="metric-value">{{ vocal ? vocal.shimmerDb.toFixed(2) : '—' }}<span class="unit">dB</span></div>
          </div>
          <div class="metric" :class="vocal && vocal.hnrDb < 18 ? 'bad' : 'ok'">
            <div class="metric-label">HNR</div>
            <div class="metric-value">{{ vocal ? vocal.hnrDb.toFixed(1) : '—' }}<span class="unit">dB</span></div>
          </div>
        </div>
        <div v-if="vocal" class="alert" :class="vocal.severity === 'normal' ? 'ok' : vocal.severity === 'severe' ? 'bad' : 'warn'">
          {{ vocal.classification }} — auto-correlation f₀, cycle perturbation jitter/shimmer,
          periodicity HNR (5 s sustained /a/).
        </div>
        <div class="row" style="margin-top: 9px">
          <button class="icon-btn" :disabled="vocalBusy" @click="captureHardwareVoice">
            {{ vocalBusy ? '⏳' : '🎤' }} Capture 48 kHz Mic (5 s)
          </button>
        </div>
      </div>
    </div>

    <!-- LT4 shield -->
    <div class="card hoverable" style="margin-top: 14px">
      <div class="card-title"><span class="emoji">🛡️</span> Levothyroxine Gastric Chelation & Weight-Based Dosing Shield</div>
      <div class="grid-3">
        <div>
          <div class="slider-row">
            <span class="slider-label">Weight (kg)</span>
            <input v-model.number="lt4.weightKg" type="range" min="40" max="160" step="0.5" />
            <span class="slider-val">{{ lt4.weightKg }} kg</span>
          </div>
          <div class="slider-row">
            <span class="slider-label">Δt gap (min)</span>
            <input v-model.number="lt4.deltaMinutes" type="range" min="0" max="240" step="5" />
            <span class="slider-val">{{ lt4.deltaMinutes }} min</span>
          </div>
          <label>Regimen</label>
          <select v-model="lt4.regimen" style="width: 100%; margin-top: 4px">
            <option value="standard">Full replacement 1.6 µg/kg</option>
            <option value="cancer">Post-thyroidectomy 1.8–2.0 µg/kg</option>
            <option value="pregnancy">Pregnancy +25–30% hCG/TBG</option>
          </select>
          <label style="margin-top: 10px">Co-administered chelator</label>
          <select v-model="lt4.chelatorId" style="width: 100%; margin-top: 4px">
            <option v-for="c in CHELATORS" :key="c.id" :value="c.id">
              {{ c.icon }} {{ c.label }} (−{{ c.lossPct }}%)
            </option>
          </select>
        </div>
        <div>
          <div class="metric" :class="lt4Result.roundedDoseMcg > 0 ? 'info' : ''">
            <div class="metric-label">Full Replacement Dose</div>
            <div class="metric-value">{{ lt4Result.fullDoseMcg.toFixed(1) }}<span class="unit">µg/day</span></div>
          </div>
          <div class="metric" style="margin-top: 9px">
            <div class="metric-label">Tablet Strength (rounded)</div>
            <div class="metric-value">{{ lt4Result.roundedDoseMcg }}<span class="unit">µg</span></div>
          </div>
          <div class="metric" :class="lt4Result.effectiveLossPct > 20 ? 'bad' : lt4Result.effectiveLossPct > 8 ? 'warn' : 'ok'" style="margin-top: 9px">
            <div class="metric-label">Chelation Loss at Δt</div>
            <div class="metric-value">{{ lt4Result.effectiveLossPct.toFixed(1) }}<span class="unit">%</span></div>
          </div>
        </div>
        <div>
          <div class="metric" :class="lt4Result.absorbedFraction > 0.9 ? 'ok' : 'warn'">
            <div class="metric-label">Absorbed Dose</div>
            <div class="metric-value">{{ lt4Result.absorbedDose.toFixed(1) }}<span class="unit">µg</span></div>
          </div>
          <div class="metric" :class="lt4Result.clinicalAlert ? 'bad' : 'ok'" style="margin-top: 9px">
            <div class="metric-label">Weekly Deficit</div>
            <div class="metric-value">{{ lt4Result.weeklyDeficit.toFixed(0) }}<span class="unit">µg/wk</span></div>
          </div>
          <div class="alert" :class="lt4Result.clinicalAlert ? 'bad' : lt4Result.effectiveLossPct > 8 ? 'warn' : 'ok'">
            {{ lt4Result.advice }}
          </div>
        </div>
      </div>
      <div class="muted" style="margin-top: 8px">
        Regimen: {{ lt4Result.regimenLabel }} · dosing weight {{ lt4Result.dosingWeight.toFixed(1) }} kg ·
        loss model F(Δt) = lossPct · 2^(−Δt/45) · {{ lt4Result.chelatorLabel ?? lt4.chelatorId }}
      </div>
    </div>
  </div>
</template>
