<script setup>
/**
 * MobileApkFrame.vue — interactive phone bezel preview with gyro/status bar.
 * Renders the active module inside a scaled 390×800 viewport so desktop
 * users can preview the native APK layout in real time.
 */
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';

const props = defineProps({
  moduleLabel: { type: String, default: 'Module' },
  moduleIcon: { type: String, default: '🧬' },
  batteryPct: { type: Number, default: 87 },
});

const tilt = ref({ x: 0, y: 0 });
const gyroActive = ref(false);
const clock = ref('');
let timer = 0;
let gyroHandler = null;

function updateClock() {
  const d = new Date();
  clock.value = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

async function toggleGyro() {
  if (gyroActive.value) {
    window.removeEventListener('deviceorientation', gyroHandler);
    gyroActive.value = false;
    tilt.value = { x: 0, y: 0 };
    return;
  }
  try {
    // iOS permission gate
    if (typeof DeviceOrientationEvent?.requestPermission === 'function') {
      const p = await DeviceOrientationEvent.requestPermission();
      if (p !== 'granted') return;
    }
    gyroHandler = (e) => {
      tilt.value = {
        x: Math.max(-1, Math.min(1, (e.beta ?? 0) / 60)),
        y: Math.max(-1, Math.min(1, (e.gamma ?? 0) / 45)),
      };
    };
    window.addEventListener('deviceorientation', gyroHandler);
    gyroActive.value = true;
  } catch {
    // Desktop: simulate gentle drift
    gyroActive.value = true;
    let a = 0;
    gyroHandler = null;
    const sim = setInterval(() => {
      if (!gyroActive.value) {
        clearInterval(sim);
        tilt.value = { x: 0, y: 0 };
        return;
      }
      a += 0.04;
      tilt.value = { x: Math.sin(a) * 0.3, y: Math.cos(a * 0.7) * 0.4 };
    }, 60);
    gyroHandler = () => {};
    const stop = () => {
      if (!gyroActive.value) clearInterval(sim);
      else setTimeout(stop, 200);
    };
    stop();
  }
}

const bezelTransform = computed(() => {
  const { x, y } = tilt.value;
  return `perspective(1200px) rotateX(${(-y * 6).toFixed(2)}deg) rotateY(${(x * 8).toFixed(2)}deg)`;
});

onMounted(() => {
  updateClock();
  timer = window.setInterval(updateClock, 15_000);
});

onBeforeUnmount(() => {
  clearInterval(timer);
  if (gyroHandler) window.removeEventListener('deviceorientation', gyroHandler);
});
</script>

<template>
  <div class="mobile-frame-stage">
    <div class="phone-bezel" :style="{ transform: bezelTransform }">
      <div class="phone-notch"></div>
      <button class="gyro-pill" :title="gyroActive ? 'Disable gyro tilt' : 'Enable gyro tilt preview'" @click="toggleGyro">
        {{ gyroActive ? '🧭 GYRO ON' : '🧭 GYRO' }}
      </button>
      <div class="phone-statusbar">
        <span>{{ clock }}</span>
        <span>ENDO-SPECTRA</span>
        <span>📶 {{ batteryPct }}%</span>
      </div>
      <div class="phone-viewport">
        <div class="card">
          <div class="card-title">
            <span class="emoji">{{ moduleIcon }}</span>
            {{ moduleLabel }}
          </div>
          <div class="muted">
            Native APK frame preview — Capacitor 6 bridge, Java 17 sensor plugins and the
            offline IndexedDB vault run identically inside the packaged app.
          </div>
        </div>
        <slot></slot>
        <div class="pill-note">
          📦 Tap “⬇️ APK” in the header to install this exact experience on your phone
          (SHA-256 verified · QR scan · zero-404 streamer).
        </div>
      </div>
      <div class="phone-home-indicator"></div>
    </div>
  </div>
</template>
