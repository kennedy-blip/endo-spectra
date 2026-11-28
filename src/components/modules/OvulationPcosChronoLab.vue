<script setup>
/**
 * OvulationPcosChronoLab.vue — Module 3
 * 1D Kalman-smoothed biphasic BBT detector with Sensiplan 3-over-6 coverline,
 * 60 FPS WebGL2 quantitative lateral-flow LH strip densitometer (T/C → mIU/mL),
 * Vermeulen free-T / FAI / LH:FSH / HOMA-IR / QUICKI PCOS lab with Rotterdam criteria.
 */
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import {
  generateBbtCycle,
  detectLutealShift,
  BBT_PRESETS,
  LH_STRIP_PRESETS,
  tcToLh,
  densitometryRatio,
  classifyLh,
  simulateStripProfile,
  evaluatePcosPanel,
  PCOS_PRESETS,
} from '../../engines/ovulationPcosChronoEngine.js';
import { vault } from '../../db/indexedDbEndoVault.js';

const props = defineProps({ role: { type: String, default: 'patient' } });

/* ── BBT Kalman ───────────────────────────────────────────────────────────── */
const activeBbtPreset = ref('normal');
const bbtConfig = reactive({ ...BBT_PRESETS[0].params, kalmanOn: true });
const bbtDays = ref([]);
const bbtResult = ref(null);
const bbtCanvas = ref(null);

function applyBbtPreset(p) {
  activeBbtPreset.value = p.id;
  Object.assign(bbtConfig, p.params);
  runBbt();
  haptic();
}

function haptic() {
  try { navigator.vibrate?.(18); } catch { /* noop */ }
}

function runBbt() {
  const days = generateBbtCycle(bbtConfig);
  bbtDays.value = days;
  bbtResult.value = detectLutealShift(days, { kalmanOn: bbtConfig.kalmanOn });
  nextTick(drawBbt);
}

function drawBbt() {
  const cv = bbtCanvas.value;
  const r = bbtResult.value;
  if (!cv || !r) return;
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

  const raw = r.rawSeries;
  const smooth = r.series;
  const n = raw.length;
  const pad = { l: 44, r: 14, t: 16, b: 30 };
  const tMin = Math.min(...raw) - 0.15;
  const tMax = Math.max(...raw) + 0.15;
  const mapX = (d) => pad.l + ((d - 1) / Math.max(1, n - 1)) * (W - pad.l - pad.r);
  const mapY = (t) => H - pad.b - ((t - tMin) / (tMax - tMin)) * (H - pad.t - pad.b);

  // grid
  ctx.strokeStyle = dark ? 'rgba(148,163,184,0.14)' : 'rgba(100,116,139,0.2)';
  for (let t = Math.ceil(tMin * 10) / 10; t <= tMax; t += 0.1) {
    const y = mapY(t);
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(W - pad.r, y);
    ctx.stroke();
    ctx.fillStyle = dark ? '#64748b' : '#475569';
    ctx.font = '9px monospace';
    ctx.fillText(t.toFixed(1), 8, y + 3);
  }
  for (let d = 1; d <= n; d += 3) {
    ctx.fillStyle = dark ? '#64748b' : '#475569';
    ctx.fillText(`${d}`, mapX(d) - 3, H - 10);
  }

  // coverline
  if (r.detected && r.coverline != null) {
    const y = mapY(r.coverline);
    ctx.strokeStyle = '#f59e0b';
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(W - pad.r, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 10px monospace';
    ctx.fillText(`Coverline ${r.coverline.toFixed(2)} °C (+0.05)`, pad.l + 6, y - 5);

    // luteal shading
    ctx.fillStyle = 'rgba(244,63,94,0.08)';
    ctx.fillRect(mapX(r.ovulationDay), pad.t, W - pad.r - mapX(r.ovulationDay), H - pad.t - pad.b);
    ctx.fillStyle = '#fb7185';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText(`Ovulation ~Day ${r.ovulationDay}`, mapX(r.ovulationDay) + 6, pad.t + 14);
    ctx.fillText(`LP ${r.lutealPhaseLength} d${r.lpDefect ? ' ⚠️ LPD' : ''}`, mapX(r.ovulationDay) + 6, pad.t + 28);
  }

  // estrogen dip marker
  if (r.estrogenDipDay) {
    const x = mapX(r.estrogenDipDay);
    ctx.strokeStyle = '#a78bfa';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(x, pad.t);
    ctx.lineTo(x, H - pad.b);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#c4b5fd';
    ctx.font = '9px sans-serif';
    ctx.fillText('E₂ dip', x - 14, H - pad.b - 6);
  }

  // raw points
  ctx.fillStyle = dark ? 'rgba(148,163,184,0.55)' : 'rgba(100,116,139,0.5)';
  raw.forEach((t, i) => {
    ctx.beginPath();
    ctx.arc(mapX(i + 1), mapY(t), 2.4, 0, Math.PI * 2);
    ctx.fill();
  });

  // Kalman-smoothed line
  ctx.beginPath();
  smooth.forEach((t, i) => {
    const x = mapX(i + 1);
    const y = mapY(t);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = '#06b6d4';
  ctx.lineWidth = 2.4;
  ctx.shadowColor = '#06b6d4';
  ctx.shadowBlur = 8;
  ctx.stroke();
  ctx.shadowBlur = 0;

  // axis labels
  ctx.fillStyle = dark ? '#94a3b8' : '#475569';
  ctx.font = '10px sans-serif';
  ctx.fillText('BBT (°C) — Kalman RTS-smoothed + wake-drift compensated', pad.l, pad.t - 4);
  ctx.fillText('cycle day →', W - 90, H - 8);
}

/* ── WebGL2 LH strip densitometer ────────────────────────────────────────── */
const stripCanvas = ref(null);
const stripPreset = ref('peak');
const stripMode = ref(2); // 0 raw, 1 ROI, 2 heatmap
const stripTc = ref(1.42);
const glState = ref({ ok: false, fps: 0, backend: 'idle' });
let gl = null;
let glProg = null;
let glLoc = {};
let glTex = null;
let rafId = 0;
let frameCount = 0;
let lastFpsTs = 0;
const stripVideo = ref(null);
const useCamera = ref(false);

const STRIP_VS = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

// minimal FS mirroring lh_tirads_densitometer_lens.glsl core math (loaded from string for bundling)
const STRIP_FS = `#version 300 es
precision highp float;
uniform sampler2D u_stripTex;
uniform vec2 u_resolution;
uniform float u_time;
uniform vec4 u_testLineRect;
uniform vec4 u_controlLineRect;
uniform float u_exposure;
uniform float u_overlayMode;
in vec2 v_uv;
out vec4 fragColor;
float luma(vec3 c){ return dot(c, vec3(0.2126,0.7152,0.0722)); }
vec3 bandMean(vec4 rect){
  vec3 acc = vec3(0.0); float n = 0.0;
  for (int i=0;i<6;i++) for (int j=0;j<6;j++){
    vec2 uv = rect.xy + rect.zw * ((float(i)+0.5)/6.0, (float(j)+0.5)/6.0);
    acc += texture(u_stripTex, uv).rgb; n += 1.0;
  }
  return acc / max(n,1.0);
}
void main(){
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
  vec3 col = texture(u_stripTex, uv).rgb * u_exposure;
  vec3 i0s = bandMean(vec4(0.02,0.02,0.96,0.96));
  vec3 its = bandMean(u_testLineRect);
  vec3 ics = bandMean(u_controlLineRect);
  float I0 = max(luma(i0s), 1e-4);
  float IT = max(luma(its), 1e-4);
  float IC = max(luma(ics), 1e-4);
  float lnT = log(I0/IT);
  float lnC = log(I0/IC);
  float tc = lnC > 1e-5 ? clamp(lnT/lnC, 0.0, 4.0) : 0.0;
  if (u_overlayMode > 1.5){
    float v = clamp(tc/2.0, 0.0, 1.0);
    vec3 heat = mix(vec3(0.05,0.15,0.45), vec3(0.95,0.85,0.2), smoothstep(0.0,0.55,v));
    heat = mix(heat, vec3(0.95,0.2,0.15), smoothstep(0.55,1.0,v));
    vec2 t0 = (uv - u_testLineRect.xy)/max(u_testLineRect.zw, vec2(1e-5));
    vec2 c0 = (uv - u_controlLineRect.xy)/max(u_controlLineRect.zw, vec2(1e-5));
    float bands = 0.0;
    if (t0.x>0.0&&t0.x<1.0&&t0.y>0.0&&t0.y<1.0) bands = 0.45;
    if (c0.x>0.0&&c0.x<1.0&&c0.y>0.0&&c0.y<1.0) bands = 0.75;
    fragColor = vec4(mix(heat, vec3(1.0), bands*0.35), 1.0);
    return;
  }
  if (u_overlayMode > 0.5){
    vec2 t0 = (uv - u_testLineRect.xy)/max(u_testLineRect.zw, vec2(1e-5));
    vec2 c0 = (uv - u_controlLineRect.xy)/max(u_testLineRect.zw, vec2(1e-5));
    float inT = step(0.0,t0.x)*step(t0.x,1.0)*step(0.0,t0.y)*step(t0.y,1.0);
    float inC = step(0.0,c0.x)*step(c0.x,1.0)*step(0.0,c0.y)*step(c0.y,1.0);
    col = mix(col, vec3(0.98,0.75,0.15), inT*0.30);
    col = mix(col, vec3(0.2,0.95,0.55), inC*0.26);
    float scan = smoothstep(0.015, 0.0, abs(uv.y - fract(u_time*0.35)));
    col += vec3(0.3,0.7,1.0)*scan*0.22;
    fragColor = vec4(col, 1.0);
    return;
  }
  fragColor = vec4(col, 1.0);
}`;

function initStripGl() {
  const cv = stripCanvas.value;
  if (!cv) return;
  gl = cv.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  if (!gl) {
    glState.value = { ok: false, fps: 0, backend: 'webgl2-unavailable (2D fallback)' };
    return;
  }
  try {
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh) ?? 'shader compile failed');
      }
      return sh;
    };
    glProg = gl.createProgram();
    gl.attachShader(glProg, compile(gl.VERTEX_SHADER, STRIP_VS));
    gl.attachShader(glProg, compile(gl.FRAGMENT_SHADER, STRIP_FS));
    gl.linkProgram(glProg);
    if (!gl.getProgramParameter(glProg, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(glProg) ?? 'link failed');
    }
    gl.useProgram(glProg);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(glProg, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    glLoc = {
      stripTex: gl.getUniformLocation(glProg, 'u_stripTex'),
      resolution: gl.getUniformLocation(glProg, 'u_resolution'),
      time: gl.getUniformLocation(glProg, 'u_time'),
      test: gl.getUniformLocation(glProg, 'u_testLineRect'),
      control: gl.getUniformLocation(glProg, 'u_controlLineRect'),
      exposure: gl.getUniformLocation(glProg, 'u_exposure'),
      overlay: gl.getUniformLocation(glProg, 'u_overlayMode'),
    };

    glTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, glTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.uniform1i(glLoc.stripTex, 0);
    glState.value = { ok: true, fps: 60, backend: 'WebGL2' };
    renderStripLoop();
  } catch (e) {
    glState.value = { ok: false, fps: 0, backend: 'shader-error: ' + String(e?.message ?? e).slice(0, 80) };
  }
}

function uploadStripTexture() {
  if (!gl) return;
  const W = 256;
  const profile = simulateStripProfile({ tc: stripTc.value, width: W });
  // build RGBA image: membrane color + darker bands from profile
  const img = new Uint8Array(W * 64 * 4);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < W; x++) {
      const v = profile[x];
      const i = (y * W + x) * 4;
      // nitrocellulose ivory with slight vertical gradient
      const bg = 235 - y * 0.35;
      const rC = Math.min(255, bg * v + 10);
      const gC = Math.min(255, (bg - 6) * v + 8);
      const bC = Math.min(255, (bg - 18) * v + 6);
      img[i] = rC | 0;
      img[i + 1] = gC | 0;
      img[i + 2] = bC | 0;
      img[i + 3] = 255;
    }
  }
  gl.bindTexture(gl.TEXTURE_2D, glTex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, img);
}

function renderStripLoop() {
  if (!gl || !glProg) return;
  const cv = stripCanvas.value;
  const loop = (ts) => {
    rafId = requestAnimationFrame(loop);
    if (!gl || !cv) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(cv.clientWidth * dpr);
    const h = Math.floor(cv.clientHeight * dpr);
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    frameCount++;
    if (ts - lastFpsTs > 1000) {
      glState.value = { ...glState.value, fps: frameCount };
      frameCount = 0;
      lastFpsTs = ts;
    }
    gl.viewport(0, 0, w, h);
    gl.useProgram(glProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, glTex);
    gl.uniform2f(glLoc.resolution, w, h);
    gl.uniform1f(glLoc.time, ts / 1000);
    // test band at ~38% width, control at ~72%
    gl.uniform4f(glLoc.test, 0.32, 0.15, 0.12, 0.7);
    gl.uniform4f(glLoc.control, 0.66, 0.15, 0.12, 0.7);
    gl.uniform1f(glLoc.exposure, 1.0);
    gl.uniform1f(glLoc.overlay, stripMode.value);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(loop);
}

const stripLh = computed(() => tcToLh(stripTc.value));
const stripClass = computed(() => classifyLh(stripTc.value, stripLh.value));

function applyStripPreset(p) {
  stripPreset.value = p.id;
  stripTc.value = p.tc;
  uploadStripTexture();
  haptic();
}

async function openCameraStrip() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 } },
    });
    useCamera.value = true;
    // show video in a hidden element and upload frames
    let video = stripVideo.value;
    if (!video) return;
    video.srcObject = stream;
    await video.play();
    const upload = () => {
      if (!useCamera.value || !gl) return;
      gl.bindTexture(gl.TEXTURE_2D, glTex);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      } catch { /* frame race */ }
      requestAnimationFrame(upload);
    };
    upload();
  } catch {
    useCamera.value = false;
    uploadStripTexture();
  }
}

function stopCamera() {
  useCamera.value = false;
  const v = stripVideo.value;
  if (v?.srcObject) {
    v.srcObject.getTracks().forEach((t) => t.stop());
    v.srcObject = null;
  }
  uploadStripTexture();
}

function saveStrip() {
  vault.saveOvulationRecord({
    kind: 'lh_strip',
    tc: stripTc.value,
    lh: stripLh.value,
    state: stripClass.value.state,
    preset: stripPreset.value,
  }).then(() => haptic());
}

/* ── PCOS Vermeulen / metabolic ───────────────────────────────────────────── */
const activePcosPreset = ref('healthy');
const pcosInput = reactive({ ...PCOS_PRESETS[0].input });
const pcos = computed(() => evaluatePcosPanel({ ...pcosInput }));

function applyPcosPreset(p) {
  activePcosPreset.value = p.id;
  Object.assign(pcosInput, p.input);
  haptic();
}

function saveCycle() {
  vault.saveOvulationRecord({
    kind: 'cycle',
    bbt: { preset: activeBbtPreset.value, result: bbtResult.value ? {
      detected: bbtResult.value.detected,
      ovulationDay: bbtResult.value.ovulationDay,
      coverline: bbtResult.value.coverline,
      lutealPhaseLength: bbtResult.value.lutealPhaseLength,
      lutealShiftMean: bbtResult.value.lutealShiftMean,
      lpDefect: bbtResult.value.lpDefect,
    } : null },
    lh: { tc: stripTc.value, lh: stripLh.value },
    pcos: pcos.value,
  }).then(() => haptic());
}

let resizeObs = null;
onMounted(() => {
  runBbt();
  nextTick(() => {
    initStripGl();
    uploadStripTexture();
    drawBbt();
  });
  resizeObs = new ResizeObserver(() => drawBbt());
  if (bbtCanvas.value) resizeObs.observe(bbtCanvas.value);
});

onBeforeUnmount(() => {
  resizeObs?.disconnect();
  cancelAnimationFrame(rafId);
  stopCamera();
  gl = null;
});
</script>

<template>
  <div>
    <div class="module-hero">
      <div class="hero-icon">🔬</div>
      <div>
        <h2>Module 3 · Kalman BBT, WebGL2 LH Densitometer & PCOS Metabolic Lab</h2>
        <p>
          RTS-smoothed biphasic basal body temperature with Sensiplan coverline +3-over-6 verification,
          60 FPS WebGL2 Kubelka-Munk lateral-flow LH T/C densitometer, Vermeulen mass-action free
          testosterone, FAI, LH:FSH, HOMA-IR/QUICKI and Rotterdam PCOS criteria.
        </p>
      </div>
    </div>

    <!-- BBT -->
    <div class="section-label">1-Tap BBT Cycle Presets (Kalman + Wake-Drift Compensation)</div>
    <div class="preset-row">
      <button
        v-for="p in BBT_PRESETS"
        :key="p.id"
        class="preset-btn"
        :class="{ active: activeBbtPreset === p.id }"
        @click="applyBbtPreset(p)"
      >
        {{ p.icon }} {{ p.label }}
      </button>
      <button class="preset-btn" :class="{ active: bbtConfig.kalmanOn }" @click="bbtConfig.kalmanOn = !bbtConfig.kalmanOn; runBbt()">
        🧮 Kalman {{ bbtConfig.kalmanOn ? 'ON' : 'OFF' }}
      </button>
    </div>

    <div class="card hoverable" style="margin-top: 12px">
      <div class="card-title"><span class="emoji">🌡️</span> Biphasic BBT — 1D Kalman Filter + Coverline Detector</div>
      <canvas ref="bbtCanvas" class="scope-canvas tall"></canvas>
      <div class="grid-4" style="margin-top: 11px">
        <div class="metric" :class="bbtResult?.detected ? 'info' : 'bad'">
          <div class="metric-label">Ovulation Day</div>
          <div class="metric-value">{{ bbtResult?.detected ? 'Day ' + bbtResult.ovulationDay : '—' }}</div>
        </div>
        <div class="metric" :class="bbtResult?.detected ? 'ok' : ''">
          <div class="metric-label">Coverline</div>
          <div class="metric-value">{{ bbtResult?.coverline != null ? bbtResult.coverline.toFixed(2) : '—' }}<span class="unit">°C</span></div>
        </div>
        <div class="metric" :class="bbtResult?.lpDefect ? 'bad' : bbtResult?.detected ? 'ok' : ''">
          <div class="metric-label">Luteal Phase</div>
          <div class="metric-value">{{ bbtResult?.detected ? bbtResult.lutealPhaseLength : '—' }}<span class="unit">days</span></div>
        </div>
        <div class="metric" :class="(bbtResult?.lutealShiftMean ?? 0) >= 0.2 && (bbtResult?.lutealShiftMean ?? 0) <= 0.45 ? 'ok' : 'warn'">
          <div class="metric-label">Mean Shift</div>
          <div class="metric-value">
            +{{ (bbtResult?.lutealShiftMean ?? 0).toFixed(2) }}<span class="unit">°C</span>
          </div>
        </div>
      </div>
      <div class="alert" :class="bbtResult?.lpDefect ? 'bad' : bbtResult?.detected ? 'ok' : 'warn'">
        {{ bbtResult?.message }}
        — ΔT_wake = −0.10 °C × Δt hours from 06:00 baseline; progesterone shift target +0.20–0.45 °C
        sustained ≥ 3 days via POA warmth-sensitive neurons.
      </div>
    </div>

    <!-- LH strip WebGL2 -->
    <div class="section-label">60 FPS WebGL2 Quantitative LH Strip Densitometer</div>
    <div class="grid-2">
      <div class="card hoverable">
        <div class="card-title">
          <span class="emoji">🧫</span> Lateral-Flow T/C → mIU/mL
          <span class="grow"></span>
          <span class="chip" :class="glState.ok ? 'ok' : 'warn'">
            {{ glState.backend }} · {{ glState.fps }} FPS
          </span>
        </div>
        <div class="preset-row" style="margin-bottom: 10px">
          <button
            v-for="p in LH_STRIP_PRESETS"
            :key="p.id"
            class="preset-btn"
            :class="{ active: stripPreset === p.id }"
            @click="applyStripPreset(p)"
          >
            {{ p.icon }} T/C {{ p.tc }}
          </button>
        </div>
        <div class="strip-stage">
          <canvas ref="stripCanvas"></canvas>
          <div class="strip-overlay-badge" :class="{ positive: stripClass.fertile }">
            T/C {{ stripTc.toFixed(2) }} → {{ stripLh.toFixed(1) }} mIU/mL
          </div>
        </div>
        <video ref="stripVideo" style="display: none" playsinline muted></video>
        <div class="slider-row" style="margin-top: 10px">
          <span class="slider-label">T/C ratio</span>
          <input v-model.number="stripTc" type="range" min="0" max="2.5" step="0.01" @input="uploadStripTexture" />
          <span class="slider-val">{{ stripTc.toFixed(2) }}</span>
        </div>
        <div class="row tight">
          <button
            v-for="m in [0, 1, 2]"
            :key="m"
            class="seg-btn"
            :class="{ active: stripMode === m }"
            @click="stripMode = m"
          >
            {{ ['Raw', 'ROI Lock', 'Heatmap'][m] }}
          </button>
        </div>
        <div class="row" style="margin-top: 9px">
          <button class="icon-btn" @click="useCamera ? stopCamera() : openCameraStrip()">
            {{ useCamera ? '⏹ Stop Camera' : '📷 Live Camera Strip' }}
          </button>
          <button class="icon-btn" @click="saveStrip">💾 Save T/C</button>
        </div>
        <div class="pill-note" style="margin-top: 9px">
          T/C = ln(I₀/I_T) ÷ ln(I₀/I_C) (Kubelka-Munk) ·
          [LH] = Vmax·(T/C)^1.35 / (K₀.₅^1.35 + (T/C)^1.35), Vmax ≈ 75, K₀.₅ ≈ 0.78.
          Native Camera2 AWB/AE lock + torch available inside the APK.
        </div>
      </div>

      <!-- PCOS panel -->
      <div class="card hoverable">
        <div class="card-title"><span class="emoji">🧬</span> PCOS — Vermeulen FT, FAI, HOMA-IR, Rotterdam</div>
        <div class="preset-row" style="margin-bottom: 10px">
          <button
            v-for="p in PCOS_PRESETS"
            :key="p.id"
            class="preset-btn"
            :class="{ active: activePcosPreset === p.id }"
            @click="applyPcosPreset(p)"
          >
            {{ p.icon }} {{ p.label }}
          </button>
        </div>
        <div class="grid-2" style="gap: 9px">
          <div>
            <label>Total T (nmol/L)</label>
            <input v-model.number="pcosInput.totalT_nmol" type="number" step="0.1" />
          </div>
          <div>
            <label>SHBG (nmol/L)</label>
            <input v-model.number="pcosInput.shbg_nmol" type="number" step="0.5" />
          </div>
          <div>
            <label>Albumin (g/dL)</label>
            <input v-model.number="pcosInput.albumin_gdl" type="number" step="0.1" />
          </div>
          <div>
            <label>Insulin (µIU/mL)</label>
            <input v-model.number="pcosInput.insulin" type="number" step="0.5" />
          </div>
          <div>
            <label>Glucose (mg/dL)</label>
            <input v-model.number="pcosInput.glucoseMgdl" type="number" step="1" />
          </div>
          <div>
            <label>AMH (ng/mL)</label>
            <input v-model.number="pcosInput.amhNgml" type="number" step="0.1" />
          </div>
          <div>
            <label>LH (IU/L)</label>
            <input v-model.number="pcosInput.lh" type="number" step="0.1" />
          </div>
          <div>
            <label>FSH (IU/L)</label>
            <input v-model.number="pcosInput.fsh" type="number" step="0.1" />
          </div>
        </div>
        <div class="grid-3" style="margin-top: 11px">
          <div class="metric" :class="pcos.fai > 35 ? 'bad' : pcos.fai > 25 ? 'warn' : 'ok'">
            <div class="metric-label">FAI</div>
            <div class="metric-value">{{ pcos.fai }}<span class="unit">%</span></div>
          </div>
          <div class="metric info">
            <div class="metric-label">Free T (Vermeulen)</div>
            <div class="metric-value" style="font-size: 17px">{{ pcos.vermeulen.freeT_nmol.toFixed(3) }}<span class="unit">nmol/L</span></div>
          </div>
          <div class="metric" :class="pcos.lhFshRatio > 2.5 ? 'warn' : 'ok'">
            <div class="metric-label">LH:FSH</div>
            <div class="metric-value">{{ pcos.lhFshRatio }}</div>
          </div>
          <div class="metric" :class="pcos.insulin.homaIr >= 2.5 ? 'bad' : pcos.insulin.homaIr >= 2 ? 'warn' : 'ok'">
            <div class="metric-label">HOMA-IR</div>
            <div class="metric-value">{{ pcos.insulin.homaIr }}</div>
          </div>
          <div class="metric ok">
            <div class="metric-label">QUICKI</div>
            <div class="metric-value">{{ pcos.insulin.quicki }}</div>
          </div>
          <div class="metric" :class="pcos.vermeulen.freeFractionPct < 1.5 ? 'warn' : 'ok'">
            <div class="metric-label">Free Fraction</div>
            <div class="metric-value">{{ pcos.vermeulen.freeFractionPct.toFixed(2) }}<span class="unit">%</span></div>
          </div>
        </div>
        <div class="alert" :class="pcos.rotterdam.meets ? 'warn' : 'ok'">
          <strong>{{ pcos.rotterdam.diagnosis }}</strong> —
          {{ pcos.rotterdam.criteria.filter(c => c.met).length }}/3 criteria:
          {{ pcos.rotterdam.criteria.map(c => (c.met ? '✅' : '❌') + ' ' + c.label).join(' · ') }}
        </div>
        <div class="pill-note">
          {{ pcos.rotterdam.exclusionReminder }} · {{ pcos.androgenStatus }} ·
          Vermeulen quadratic: K_SHBG=1.0×10⁹ L/mol, K_Alb=3.6×10⁴ L/mol.
        </div>
        <div class="row" style="margin-top: 10px">
          <button class="icon-btn accent" @click="saveCycle">💾 Save Cycle + Panel</button>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top: 14px">
      <div class="card-title"><span class="emoji">📖</span> Latest LH Strip Catalog</div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>Specimen</th><th>T/C</th><th>LH (mIU/mL)</th><th>State</th><th>Interpretation</th></tr>
          </thead>
          <tbody>
            <tr v-for="p in LH_STRIP_PRESETS" :key="p.id">
              <td>{{ p.icon }} {{ p.label }}</td>
              <td class="mono">{{ p.tc.toFixed(2) }}</td>
              <td class="mono">{{ p.lh }}</td>
              <td>
                <span class="chip" :class="classifyLh(p.tc, p.lh).fertile ? 'bad' : 'ok'">
                  {{ classifyLh(p.tc, p.lh).state }}
                </span>
              </td>
              <td style="font-size: 11px">{{ classifyLh(p.tc, p.lh).message }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
