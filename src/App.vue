<script setup>
/**
 * App.vue — ENDO-SPECTRA main shell:
 * Layer 0 WebGL2 pulsatile underlay → Layer 1 frosted workspace deck →
 * Layer 2 module cards → Layer 3 depth-push modals + gooey dock + film grain.
 * Desktop/Mobile layout switcher, 4 themes, 3-tier RBAC, hardware gatekeeper,
 * polyglot inspector and one-tap APK modal.
 */
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import HeaderWorkstation from './components/HeaderWorkstation.vue';
import GooeyNavDock from './components/GooeyNavDock.vue';
import MobileApkFrame from './components/MobileApkFrame.vue';
import HardwareGatekeeperModal from './components/HardwareGatekeeperModal.vue';
import PolyglotAdminModal from './components/PolyglotAdminModal.vue';
import ApkDownloadModal from './components/ApkDownloadModal.vue';

import ThyroidSpinaBiometricLab from './components/modules/ThyroidSpinaBiometricLab.vue';
import HpaCortisolSteroidLab from './components/modules/HpaCortisolSteroidLab.vue';
import OvulationPcosChronoLab from './components/modules/OvulationPcosChronoLab.vue';
import HormoneIncretinDepotPkLab from './components/modules/HormoneIncretinDepotPkLab.vue';
import TiradsDexaQuoteAuditor from './components/modules/TiradsDexaQuoteAuditor.vue';

const MODULES = [
  { id: 'thyroid', label: 'Thyroid SPINA & Biometrics', short: 'SPINA', icon: '🦋', component: ThyroidSpinaBiometricLab },
  { id: 'hpa', label: 'HPA Cortisol & Steroid Taper', short: 'HPA', icon: '⚡', component: HpaCortisolSteroidLab },
  { id: 'ovulation', label: 'Ovulation & PCOS Chrono', short: 'PCOS', icon: '🌸', component: OvulationPcosChronoLab },
  { id: 'depot', label: 'Depot PK & Viscosity', short: 'PK', icon: '💉', component: HormoneIncretinDepotPkLab },
  { id: 'tirads', label: 'TI-RADS / DEXA / Quotes', short: 'AUDIT', icon: '🏥', component: TiradsDexaQuoteAuditor },
];

const theme = ref('obsidian');
const role = ref('patient');
const layout = ref('desktop');
const activeModule = ref('thyroid');
const hwStatus = reactive({ imu: 'sim', mic: 'sim', camera: 'sim', haptics: 'sim', storage: 'sim' });
const showHardware = ref(false);
const showPolyglot = ref(false);
const showApk = ref(false);
const pointer = reactive({ x: 0.5, y: 0.5, angle: 120 });
const gyroTilt = ref(0);
const ecoMode = computed(() => theme.value === 'eco');

const activeMod = computed(() => MODULES.find((m) => m.id === activeModule.value) ?? MODULES[0]);
const anyModalOpen = computed(() => showHardware.value || showPolyglot.value || showApk.value);

const MODULE_COMPONENTS = Object.fromEntries(MODULES.map((m) => [m.id, m.component]));

function onPointerMove(e) {
  pointer.x = e.clientX / window.innerWidth;
  pointer.y = e.clientY / window.innerHeight;
  pointer.angle = Math.atan2(pointer.y - 0.5, pointer.x - 0.5) * (180 / Math.PI);
  document.documentElement.style.setProperty('--pointer-angle', `${pointer.angle + 90}deg`);
}

function onDeviceOrientation(e) {
  if (e.gamma != null) gyroTilt.value = (e.gamma * Math.PI) / 180;
}

watch(theme, (t) => {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('endo-theme', t); } catch { /* private mode */ }
});

watch(role, (r) => {
  if (r !== 'admin' && showPolyglot.value) showPolyglot.value = false;
  try { localStorage.setItem('endo-role', r); } catch { /* ignore */ }
});

function onHwStatus(s) {
  Object.assign(hwStatus, s);
}

/* ── WebGL2 Layer-0 underlay ──────────────────────────────────────────────── */
const UNDERLAY_VS = `#version 300 es
in vec2 a_pos;
void main(){ gl_Position = vec4(a_pos, 0.0, 1.0); }`;

let underlayGl = null;
let underlayProg = null;
let underlayLoc = {};
let underlayRaf = 0;
const underlayCanvas = ref(null);

// Fragment shader imported as raw string — mirrors endocrine_pulsatile_underlay.glsl
const UNDERLAY_FS = `#version 300 es
precision highp float;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_ultradianPhase;
uniform float u_thyroidMetabolicIndex;
uniform float u_cortisolLevel;
uniform vec2 u_pointer;
uniform float u_gyroTilt;
uniform float u_ecoMode;
out vec4 fragColor;
float hash21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); vec2 u=f*f*(3.0-2.0*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),u.x), mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),u.x), u.y); }
float fbm(vec2 p){ float v=0.0; float a=0.5; for(int i=0;i<4;i++){ v+=a*noise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return v; }
vec2 hexCenter(vec2 p){ vec2 s=vec2(1.0,1.7320508); vec2 a=mod(p,s)-s*0.5; vec2 b=mod(p-s*0.5,s)-s*0.5;
  vec2 gv=dot(a,a)<dot(b,b)?a:b; return p-gv; }
float hexVoronoiEdge(vec2 p, float t){ vec2 c=hexCenter(p); vec2 diff=p-c; float d=length(diff);
  float cell=hash21(c); float breathe=0.5+0.5*sin(t*0.6+cell*6.2831);
  float colloid=smoothstep(0.42+0.06*breathe,0.30,d);
  float rim=smoothstep(0.05,0.0,abs(d-0.38));
  return colloid*0.55+rim*0.8; }
float secretoryWave(vec2 uv, float t, float phase){ float w=0.0;
  float pulse=0.5+0.5*sin((t*0.9+phase*6.2831)); pulse=pow(pulse,2.2);
  vec2 pit=vec2(0.5,0.62); float r=length(uv-pit);
  w+=0.45*sin(r*22.0-t*1.7)*exp(-r*1.8)*(0.4+pulse);
  w+=0.3*sin(uv.y*14.0+t*0.8+fbm(uv*3.0+t*0.05)*3.0);
  w+=0.25*fbm(uv*6.0+vec2(t*0.12,-t*0.07));
  return w; }
vec3 palette(float m, float cortisol){
  vec3 hypo=vec3(0.24,0.28,0.62); vec3 euthy=vec3(0.16,0.55,0.72); vec3 hyper=vec3(0.98,0.52,0.28);
  vec3 base=mix(hypo,euthy,smoothstep(0.0,0.5,m));
  base=mix(base,hyper,smoothstep(0.5,1.0,m));
  vec3 stress=vec3(0.85,0.35,0.42);
  return mix(base,stress,clamp(cortisol*0.35,0.0,0.5)); }
void main(){
  vec2 frag=gl_FragCoord.xy/u_resolution;
  float aspect=u_resolution.x/max(u_resolution.y,1.0);
  vec2 uv=frag; uv.x*=aspect;
  float t=u_time;
  float m=clamp(u_thyroidMetabolicIndex,0.0,1.0);
  float cort=clamp(u_cortisolLevel,0.0,1.5);
  if(u_ecoMode>0.5){ vec3 col=palette(m,cort)*(0.22+0.18*frag.y);
    col+=palette(m,cort)*0.12*noise(uv*3.0); fragColor=vec4(col,1.0); return; }
  vec3 accent=palette(m,cort);
  vec3 deep=vec3(0.027,0.047,0.094);
  vec2 ptr=u_pointer;
  vec2 duv=uv-vec2(ptr.x*aspect,1.0-ptr.y);
  float ptrGlow=exp(-length(duv)*3.2)*0.5;
  float tilt=u_gyroTilt;
  vec2 par=vec2(cos(tilt),sin(tilt))*0.03;
  float wave=secretoryWave(uv+par,t,u_ultradianPhase);
  float hex=hexVoronoiEdge((uv+par*1.6)*7.5,t);
  float colloidAmt=0.35+0.45*m;
  float lattice=hex*colloidAmt;
  float grad=smoothstep(0.0,1.0,frag.y);
  vec3 col=deep;
  col+=accent*0.30*(0.5+0.5*wave);
  col+=accent*lattice*0.38;
  col+=vec3(0.55,0.45,0.95)*0.16*pow(max(0.0,wave),2.0);
  col+=accent*ptrGlow;
  col+=vec3(1.0)*0.04*pow(1.0-grad,3.0);
  col*=0.75+0.35*grad;
  float dither=(hash21(gl_FragCoord.xy+t)-0.5)*0.012;
  col+=dither;
  fragColor=vec4(col,1.0);
}`;

function initUnderlay() {
  const cv = underlayCanvas.value;
  if (!cv) return;
  try {
    underlayGl = cv.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' });
    if (!underlayGl) return;
    const gl = underlayGl;
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    };
    underlayProg = gl.createProgram();
    gl.attachShader(underlayProg, compile(gl.VERTEX_SHADER, UNDERLAY_VS));
    gl.attachShader(underlayProg, compile(gl.FRAGMENT_SHADER, UNDERLAY_FS));
    gl.linkProgram(underlayProg);
    if (!gl.getProgramParameter(underlayProg, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(underlayProg));
    gl.useProgram(underlayProg);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(underlayProg, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    underlayLoc = {
      resolution: gl.getUniformLocation(underlayProg, 'u_resolution'),
      time: gl.getUniformLocation(underlayProg, 'u_time'),
      ultradianPhase: gl.getUniformLocation(underlayProg, 'u_ultradianPhase'),
      metabolic: gl.getUniformLocation(underlayProg, 'u_thyroidMetabolicIndex'),
      cortisol: gl.getUniformLocation(underlayProg, 'u_cortisolLevel'),
      pointer: gl.getUniformLocation(underlayProg, 'u_pointer'),
      gyro: gl.getUniformLocation(underlayProg, 'u_gyroTilt'),
      eco: gl.getUniformLocation(underlayProg, 'u_ecoMode'),
    };
    const t0 = performance.now();
    const loop = (ts) => {
      underlayRaf = requestAnimationFrame(loop);
      const dpr = Math.min(window.devicePixelRatio || 1, ecoMode.value ? 1 : 1.5);
      const w = Math.floor(window.innerWidth * dpr);
      const h = Math.floor(window.innerHeight * dpr);
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.useProgram(underlayProg);
      const t = (ts - t0) / 1000;
      // thyroid metabolic index follows active module & theme mood
      const metabolic =
        activeModule.value === 'thyroid' ? 0.55 :
        activeModule.value === 'hpa' ? 0.5 :
        activeModule.value === 'depot' ? 0.62 : 0.5;
      const cortisol =
        activeModule.value === 'hpa' ? 0.9 :
        role.value === 'admin' ? 0.55 : 0.4;
      gl.uniform2f(underlayLoc.resolution, w, h);
      gl.uniform1f(underlayLoc.time, ecoMode.value ? t * 0.15 : t);
      gl.uniform1f(underlayLoc.ultradianPhase, (t % 1.6) / 1.6);
      gl.uniform1f(underlayLoc.metabolic, metabolic);
      gl.uniform1f(underlayLoc.cortisol, cortisol);
      gl.uniform2f(underlayLoc.pointer, pointer.x, pointer.y);
      gl.uniform1f(underlayLoc.gyro, gyroTilt.value);
      gl.uniform1f(underlayLoc.eco, ecoMode.value ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    underlayRaf = requestAnimationFrame(loop);
  } catch {
    // Shader failure: CSS gradient fallback already covers background
    underlayGl = null;
  }
}

/* ── Mobile frame slot content: mini summary of active module ────────────── */
const mobileSummary = computed(() => {
  switch (activeModule.value) {
    case 'thyroid':
      return { title: 'SPINA-GT/GD · Tremor · Voice · LT4', lines: ['Live nullcline plane', '8–12 Hz Welch PSD', 'Chelation shield'] };
    case 'hpa':
      return { title: 'RK4 HPA · CAR AUC · Taper', lines: ['24 h ultradian solver', 'AUCg/AUCi trapezoid', 'Log taper architect'] };
    case 'ovulation':
      return { title: 'Kalman BBT · LH WebGL2 · PCOS', lines: ['RTS-smoothed coverline', 'T/C → mIU/mL densitometer', 'Vermeulen FAI/HOMA-IR'] };
    case 'depot':
      return { title: 'Depot PK · Viscosity · FFM', lines: ['Flip-flop superposition', 'PTF micro-dosing', 'Quemada Hct shield'] };
    default:
      return { title: 'TI-RADS · PTH · DEXA · Quotes', lines: ['ACR scoring matrix', '4-quadrant parathyroid', 'Bill markup auditor'] };
  }
});

onMounted(() => {
  try {
    const t = localStorage.getItem('endo-theme');
    if (t) theme.value = t;
    const r = localStorage.getItem('endo-role');
    if (r) role.value = r;
  } catch { /* ignore */ }
  document.documentElement.dataset.theme = theme.value;

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('deviceorientation', onDeviceOrientation, { passive: true });

  // hardware auto-probe (non-blocking)
  nextTick(() => {
    initUnderlay();
    const win = window;
    if (win.EndoTremorVoice?.getSensorStatus) {
      win.EndoTremorVoice.getSensorStatus().then((s) => {
        hwStatus.imu = s.accelerometer ? 'active' : 'restricted';
        hwStatus.mic = s.microphone ? 'active' : 'restricted';
      }).catch(() => {});
    }
    if (typeof indexedDB !== 'undefined') hwStatus.storage = 'active';
    if (navigator.vibrate) hwStatus.haptics = 'active';
  });
});

onBeforeUnmount(() => {
  cancelAnimationFrame(underlayRaf);
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('deviceorientation', onDeviceOrientation);
});
</script>

<template>
  <!-- Layer 0: reactive WebGL2 underlay -->
  <canvas id="endo-underlay" ref="underlayCanvas" aria-hidden="true"></canvas>

  <!-- SVG defs: gooey metaball filter + film grain -->
  <svg width="0" height="0" style="position: absolute" aria-hidden="true">
    <defs>
      <filter id="endo-gooey-dock">
        <feGaussianBlur in="SourceGraphic" stdDeviation="9" result="blur" />
        <feColorMatrix
          in="blur"
          mode="matrix"
          values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 21 -9"
          result="goo"
        />
        <feComposite in="SourceGraphic" in2="goo" operator="atop" />
      </filter>
    </defs>
  </svg>

  <svg class="film-grain" aria-hidden="true">
    <filter id="endo-film-grain">
      <feTurbulence type="fractalNoise" baseFrequency="0.80" numOctaves="3" stitchTiles="stitch" />
    </filter>
    <rect width="100%" height="100%" filter="url(#endo-film-grain)" />
  </svg>

  <!-- Layer 1: frosted workspace deck (depth-push under modals) -->
  <div class="workspace-deck" :class="{ 'depth-push': anyModalOpen }">
    <HeaderWorkstation
      :theme="theme"
      :role="role"
      :layout="layout"
      :hw-status="hwStatus"
      :active-module="activeModule"
      @update:theme="theme = $event"
      @update:role="role = $event"
      @update:layout="layout = $event"
      @open-hardware="showHardware = true"
      @open-polyglot="showPolyglot = true"
      @open-apk="showApk = true"
    />

    <div class="deck-body">
      <!-- Desktop workstation -->
      <main v-if="layout === 'desktop'" class="module-stage" :key="activeModule">
        <component :is="activeMod.component" :role="role" />
      </main>

      <!-- Mobile APK frame preview -->
      <MobileApkFrame
        v-else
        :module-label="activeMod.label"
        :module-icon="activeMod.icon"
      >
        <div class="card">
          <div class="card-title"><span class="emoji">{{ activeMod.icon }}</span>{{ mobileSummary.title }}</div>
          <div v-for="l in mobileSummary.lines" :key="l" class="muted" style="padding: 3px 0">
            • {{ l }}
          </div>
        </div>
        <component :is="activeMod.component" :role="role" />
      </MobileApkFrame>

      <GooeyNavDock v-model="activeModule" :modules="MODULES" />
    </div>
  </div>

  <!-- Layer 3: modals -->
  <HardwareGatekeeperModal
    v-if="showHardware"
    @close="showHardware = false"
    @status-change="onHwStatus"
  />
  <PolyglotAdminModal v-if="showPolyglot && role === 'admin'" @close="showPolyglot = false" />
  <ApkDownloadModal
    v-if="showApk"
    @close="showApk = false"
    @open-hardware="showApk = false; showHardware = true"
  />
</template>
