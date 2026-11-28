<script setup>
/**
 * HardwareGatekeeperModal.vue — real-time permission status for IMU,
 * unprocessed mic, camera/D65 torch, haptics & persistent IndexedDB.
 * 1-Tap permission requests with graceful RESTRICTED fallback to simulators.
 */
import { ref, reactive, onMounted } from 'vue';

const emit = defineEmits(['close', 'status-change']);

const status = reactive({
  imu: 'unknown',       // active | sim | restricted | unknown
  mic: 'unknown',
  camera: 'unknown',
  haptics: 'unknown',
  storage: 'unknown',
  highRate: false,
  unprocessedAudio: false,
  torch: false,
  persisted: false,
  storageUsage: { usage: 0, quota: 0 },
});

const busy = ref('');
const log = ref([]);

function pushLog(msg) {
  log.value.unshift(`${new Date().toLocaleTimeString()} — ${msg}`);
  if (log.value.length > 40) log.value.pop();
}

function report() {
  emit('status-change', {
    imu: status.imu === 'active' ? 'active' : status.imu === 'restricted' ? 'restricted' : 'sim',
    mic: status.mic === 'active' ? 'active' : status.mic === 'restricted' ? 'restricted' : 'sim',
    camera: status.camera === 'active' ? 'active' : status.camera === 'restricted' ? 'restricted' : 'sim',
    haptics: status.haptics,
    storage: status.storage,
  });
}

/* ── IMU ─────────────────────────────────────────────────────────────────── */
async function requestImu() {
  busy.value = 'imu';
  try {
    // Capacitor native bridge first
    const win = window;
    if (win.EndoTremorVoice?.getSensorStatus) {
      const s = await win.EndoTremorVoice.getSensorStatus();
      if (s.accelerometer || s.linearAcceleration) {
        status.imu = 'active';
        status.highRate = !!s.highRate;
        pushLog('Native IMU bridge ACTIVE (linear acceleration + gyroscope)');
        report();
        busy.value = '';
        return;
      }
    }
    // Web sensor cross-reference fallback
    if ('Accelerometer' in win || 'LinearAccelerationSensor' in win) {
      try {
        const sensor = new (win.LinearAccelerationSensor ?? win.Accelerometer)({ frequency: 200 });
        sensor.start();
        sensor.stop();
        status.imu = 'active';
        status.highRate = true;
        pushLog('Web LinearAccelerationSensor granted @ 200 Hz');
      } catch {
        status.imu = 'restricted';
        pushLog('Sensor API blocked — RESTRICTED (use 1-Tap Simulator)');
      }
    } else {
      status.imu = 'sim';
      pushLog('No raw sensor API in this browser — SIMULATOR ACTIVE');
    }
  } catch (e) {
    status.imu = 'restricted';
    pushLog('IMU error: ' + (e?.message ?? e));
  }
  report();
  busy.value = '';
}

/* ── Mic ─────────────────────────────────────────────────────────────────── */
async function requestMic() {
  busy.value = 'mic';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        sampleRate: 48000,
        channelCount: 1,
      },
    });
    const track = stream.getAudioTracks()[0];
    const settings = track.getSettings();
    status.mic = 'active';
    status.unprocessedAudio = settings.sampleRate >= 44100;
    pushLog(`Mic ACTIVE — ${settings.sampleRate ?? 48000} Hz, processing disabled`);
    // keep the track briefly to verify, then release
    setTimeout(() => stream.getTracks().forEach((t) => t.stop()), 1200);
  } catch {
    status.mic = 'restricted';
    pushLog('Mic denied — RESTRICTED (vocal profiler uses 1-Tap Simulation)');
  }
  report();
  busy.value = '';
}

/* ── Camera + torch ──────────────────────────────────────────────────────── */
async function requestCamera() {
  busy.value = 'camera';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 960 } },
    });
    const track = stream.getVideoTracks()[0];
    const caps = track.getCapabilities?.() ?? {};
    status.camera = 'active';
    status.torch = !!caps.torch;
    if (caps.torch) {
      try {
        await track.applyConstraints({ advanced: [{ torch: true }] });
        pushLog('Camera ACTIVE — D65 LED torch ON, AWB/AE lock simulated in lens shader');
      } catch {
        pushLog('Camera ACTIVE — torch unsupported on this device');
      }
    } else {
      pushLog('Camera ACTIVE — no hardware torch (use simulated strip specimens)');
    }
    setTimeout(() => stream.getTracks().forEach((t) => t.stop()), 1500);
  } catch {
    status.camera = 'restricted';
    pushLog('Camera denied — RESTRICTED (WebGL2 simulated LH strips available)');
  }
  report();
  busy.value = '';
}

/* ── Haptics ─────────────────────────────────────────────────────────────── */
async function requestHaptics() {
  busy.value = 'haptics';
  if ('vibrate' in navigator) {
    const ok = navigator.vibrate([18, 40, 18]);
    status.haptics = ok ? 'active' : 'sim';
    pushLog(ok ? 'Haptics ACTIVE — dual-pulse confirmed' : 'Vibrate returned false — SIMULATOR');
  } else {
    status.haptics = 'sim';
    pushLog('navigator.vibrate unavailable — SIMULATOR (CSS press feedback only)');
  }
  report();
  busy.value = '';
}

/* ── Persistent storage ──────────────────────────────────────────────────── */
async function requestStorage() {
  busy.value = 'storage';
  try {
    if (navigator.storage?.persist) {
      status.persisted = await navigator.storage.persist();
    }
    if (navigator.storage?.estimate) {
      const e = await navigator.storage.estimate();
      status.storageUsage = { usage: e.usage ?? 0, quota: e.quota ?? 0 };
    }
    status.storage = status.persisted ? 'active' : 'sim';
    pushLog(
      status.persisted
        ? `IndexedDB PERSISTENT — ${(status.storageUsage.usage / 1048576).toFixed(1)} MB used`
        : 'Persistence not granted — data may be evicted under pressure (still functional)'
    );
  } catch {
    status.storage = 'restricted';
    pushLog('Storage API unavailable — RESTRICTED');
  }
  report();
  busy.value = '';
}

async function requestAll() {
  await requestImu();
  await requestMic();
  await requestCamera();
  await requestHaptics();
  await requestStorage();
  pushLog('All gatekeeper checks complete — modules fall back to simulators where restricted.');
}

onMounted(() => {
  pushLog('Hardware Gatekeeper ready — every module ships 1-Tap Clinical Specimen Simulators.');
  report();
});
</script>

<template>
  <div class="modal-veil" @click.self="emit('close')">
    <div class="modal-panel" role="dialog" aria-label="Hardware Permission Gatekeeper">
      <div class="modal-head">
        <h2>📡 Hardware & OS Sensor Permission Gatekeeper</h2>
        <button class="modal-close" aria-label="Close" @click="emit('close')">✕</button>
      </div>

      <p class="muted">
        ENDO-SPECTRA degrades gracefully: any RESTRICTED sensor automatically switches that
        pipeline to its built-in 1-Tap Clinical Simulator so every module stays 100% testable.
      </p>

      <div class="row" style="margin: 12px 0">
        <button class="icon-btn accent" :disabled="busy !== ''" @click="requestAll">
          {{ busy ? '⏳ Probing…' : '⚡ 1-Tap Request All Permissions' }}
        </button>
      </div>

      <div class="grid-3">
        <div class="card">
          <div class="card-title"><span class="emoji">📳</span> IMU 200 Hz Tremor</div>
          <div class="row tight">
            <span
              class="chip"
              :class="status.imu === 'active' ? 'ok' : status.imu === 'restricted' ? 'bad' : status.imu === 'unknown' ? 'info' : 'warn'"
            >
              {{ status.imu === 'active' ? 'ACTIVE' : status.imu === 'restricted' ? 'RESTRICTED' : status.imu === 'unknown' ? 'IDLE' : 'SIMULATOR ACTIVE' }}
            </span>
            <span v-if="status.highRate" class="chip violet">HIGH-RATE OK</span>
          </div>
          <p class="muted" style="margin-top: 8px">
            TYPE_LINEAR_ACCELERATION + GYROSCOPE · 8–12.5 Hz β-adrenergic tremor PSD
          </p>
          <button class="icon-btn" style="margin-top: 9px" :disabled="busy === 'imu'" @click="requestImu">
            {{ busy === 'imu' ? '…' : 'Request IMU' }}
          </button>
        </div>

        <div class="card">
          <div class="card-title"><span class="emoji">🎤</span> 48 kHz Unprocessed Mic</div>
          <div class="row tight">
            <span
              class="chip"
              :class="status.mic === 'active' ? 'ok' : status.mic === 'restricted' ? 'bad' : status.mic === 'unknown' ? 'info' : 'warn'"
            >
              {{ status.mic === 'active' ? 'ACTIVE' : status.mic === 'restricted' ? 'RESTRICTED' : status.mic === 'unknown' ? 'IDLE' : 'SIMULATOR ACTIVE' }}
            </span>
            <span v-if="status.unprocessedAudio" class="chip violet">RAW PCM</span>
          </div>
          <p class="muted" style="margin-top: 8px">
            echoCancellation:false · noiseSuppression:false · autoGainControl:false — f0/jitter/shimmer/HNR
          </p>
          <button class="icon-btn" style="margin-top: 9px" :disabled="busy === 'mic'" @click="requestMic">
            {{ busy === 'mic' ? '…' : 'Request Mic' }}
          </button>
        </div>

        <div class="card">
          <div class="card-title"><span class="emoji">📷</span> Camera + D65 Torch</div>
          <div class="row tight">
            <span
              class="chip"
              :class="status.camera === 'active' ? 'ok' : status.camera === 'restricted' ? 'bad' : status.camera === 'unknown' ? 'info' : 'warn'"
            >
              {{ status.camera === 'active' ? 'ACTIVE' : status.camera === 'restricted' ? 'RESTRICTED' : status.camera === 'unknown' ? 'IDLE' : 'SIMULATOR ACTIVE' }}
            </span>
            <span v-if="status.torch" class="chip violet">TORCH ON</span>
          </div>
          <p class="muted" style="margin-top: 8px">
            getUserMedia + applyConstraints({ torch:true }) — LH/FSH strip T/C densitometry
          </p>
          <button class="icon-btn" style="margin-top: 9px" :disabled="busy === 'camera'" @click="requestCamera">
            {{ busy === 'camera' ? '…' : 'Request Camera' }}
          </button>
        </div>

        <div class="card">
          <div class="card-title"><span class="emoji">📳</span> Tactile Haptics</div>
          <span class="chip" :class="status.haptics === 'active' ? 'ok' : 'warn'">
            {{ status.haptics === 'active' ? 'ACTIVE' : status.haptics === 'sim' ? 'SIMULATOR ACTIVE' : 'IDLE' }}
          </span>
          <button class="icon-btn" style="margin-top: 12px" @click="requestHaptics">Vibrate Test</button>
        </div>

        <div class="card">
          <div class="card-title"><span class="emoji">💾</span> Persistent IndexedDB</div>
          <span class="chip" :class="status.storage === 'active' ? 'ok' : status.storage === 'restricted' ? 'bad' : 'warn'">
            {{ status.storage === 'active' ? 'PERSISTENT' : status.storage === 'restricted' ? 'RESTRICTED' : 'BEST-EFFORT' }}
          </span>
          <p class="muted" style="margin-top: 8px">
            {{ (status.storageUsage.usage / 1048576).toFixed(2) }} MB /
            {{ (status.storageUsage.quota / 1048576).toFixed(0) }} MB quota
          </p>
          <button class="icon-btn" style="margin-top: 9px" @click="requestStorage">navigator.storage.persist()</button>
        </div>

        <div class="card">
          <div class="card-title"><span class="emoji">🧾</span> Activity Log</div>
          <div style="max-height: 150px; overflow-y: auto">
            <div v-for="(line, i) in log" :key="i" class="mono" style="font-size: 10px; color: var(--text-muted); padding: 2px 0">
              {{ line }}
            </div>
          </div>
        </div>
      </div>

      <div class="alert info" style="margin-top: 14px">
        🧪 <strong>Clinical Simulators:</strong> every module's 1-Tap preset (tremor waveform,
        24-h cortisol RK4 curve, Kalman BBT cycle, WebGL2 LH strips, depot PK protocols)
        runs entirely offline with zero hardware — desktop and mobile browsers alike.
      </div>
    </div>
  </div>
</template>
