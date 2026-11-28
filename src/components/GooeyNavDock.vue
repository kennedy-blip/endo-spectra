<script setup>
/**
 * GooeyNavDock.vue — SVG metaball liquid-mercury module navigation dock.
 * Active pill morphs through the inline filter #endo-gooey-dock.
 */
import { ref } from 'vue';

const props = defineProps({
  modules: { type: Array, required: true },
  modelValue: { type: String, default: 'thyroid' },
});
const emit = defineEmits(['update:modelValue']);

const hovered = ref(null);

function select(id) {
  emit('update:modelValue', id);
}
</script>

<template>
  <div class="gooey-dock-wrap">
    <nav class="gooey-dock" role="tablist" aria-label="ENDO-SPECTRA modules">
      <button
        v-for="m in modules"
        :key="m.id"
        role="tab"
        :aria-selected="modelValue === m.id"
        class="dock-pill"
        :class="{ active: modelValue === m.id }"
        @click="select(m.id)"
        @mouseenter="hovered = m.id"
        @mouseleave="hovered = null"
        :title="m.label"
      >
        <span class="goo-blob" aria-hidden="true"></span>
        <span class="dock-icon">{{ m.icon }}</span>
        <span>{{ m.short }}</span>
      </button>
    </nav>
  </div>
</template>
