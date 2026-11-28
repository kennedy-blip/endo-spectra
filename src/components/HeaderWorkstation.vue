<script setup>
/**
 * HeaderWorkstation.vue — theme switcher, RBAC selector,
 * Desktop/Mobile layout toggle, hardware status chips, APK button.
 */
import { ref, computed } from 'vue';

const props = defineProps({
  theme: { type: String, default: 'obsidian' },
  role: { type: String, default: 'patient' },
  layout: { type: String, default: 'desktop' }, // desktop | mobile
  hwStatus: { type: Object, default: () => ({}) },
  activeModule: { type: String, default: 'thyroid' },
});
const emit = defineEmits([
  'update:theme',
  'update:role',
  'update:layout',
  'open-hardware',
  'open-polyglot',
  'open-apk',
]);

const themes = [
  { id: 'obsidian', label: 'Obsidian Lab', icon: '🌌' },
  { id: 'daylight', label: 'Daylight Frost', icon: '🧊' },
  { id: 'circadian', label: 'Melatonin Shield', icon: '🌙' },
  { id: 'eco', label: 'Eco-Glass', icon: '🍃' },
];

const roles = [
  { id: 'patient', label: 'Patient', icon: '🧍' },
  { id: 'pro', label: 'Pro MD', icon: '🩺' },
  { id: 'admin', label: 'Architect', icon: '🛠️' },
];

const hwChips = computed(() => [
  { key: 'imu', label: 'IMU 200 Hz', state: props.hwStatus.imu ?? 'sim' },
  { key: 'mic', label: '48k Mic', state: props.hwStatus.mic ?? 'sim' },
  { key: 'cam', label: 'Camera/Torch', state: props.hwStatus.camera ?? 'sim' },
]);

function stateClass(s) {
  if (s === 'active') return 'ok';
  if (s === 'restricted') return 'bad';
  return 'sim';
}
function stateText(s) {
  if (s === 'active') return 'ACTIVE';
  if (s === 'restricted') return 'RESTRICTED';
  return 'SIMULATOR';
}
</script>

<template>
  <header class="header-workstation">
    <div class="brand">
      <div class="brand-logo" aria-hidden="true">🧬</div>
      <div>
        <h1>ENDO-SPECTRA</h1>
        <div class="subtitle">
          SPINA-GT/GD · HPA CAR · Kalman BBT/LH · Depot PK · TI-RADS/DEXA · v30.0.0-polyglot
        </div>
      </div>
    </div>

    <div class="header-spacer"></div>

    <!-- Hardware status chips -->
    <div class="row tight" @click="emit('open-hardware')" style="cursor: pointer" title="Hardware Gatekeeper">
      <span
        v-for="c in hwChips"
        :key="c.key"
        class="chip"
        :class="stateClass(c.state)"
      >
        <span class="ring-badge" :class="stateClass(c.state)"></span>
        {{ c.label }} · {{ stateText(c.state) }}
      </span>
    </div>

    <!-- Desktop / Mobile layout switcher -->
    <div class="header-group" role="group" aria-label="Layout">
      <button
        class="seg-btn"
        :class="{ active: layout === 'desktop' }"
        @click="emit('update:layout', 'desktop')"
      >
        ▦ Desktop Workstation
      </button>
      <button
        class="seg-btn"
        :class="{ active: layout === 'mobile' }"
        @click="emit('update:layout', 'mobile')"
      >
        📱 Mobile APK Frame
      </button>
    </div>

    <!-- Theme switcher -->
    <div class="header-group" role="group" aria-label="Theme">
      <button
        v-for="t in themes"
        :key="t.id"
        class="seg-btn"
        :class="{ active: theme === t.id }"
        :title="t.label"
        @click="emit('update:theme', t.id)"
      >
        {{ t.icon }}
      </button>
    </div>

    <!-- RBAC switcher -->
    <div class="header-group" role="group" aria-label="Role">
      <button
        v-for="r in roles"
        :key="r.id"
        class="seg-btn"
        :class="{ active: role === r.id }"
        :title="r.label"
        @click="emit('update:role', r.id)"
      >
        {{ r.icon }} {{ r.label }}
      </button>
    </div>

    <button class="icon-btn" title="Hardware Permission Gatekeeper" @click="emit('open-hardware')">
      📡
    </button>
    <button
      v-if="role === 'admin'"
      class="icon-btn"
      title="Polyglot Runtime Inspector"
      @click="emit('open-polyglot')"
    >
      🔬
    </button>
    <button class="icon-btn accent" title="Download Android APK" @click="emit('open-apk')">
      ⬇️ APK
    </button>
  </header>
</template>
