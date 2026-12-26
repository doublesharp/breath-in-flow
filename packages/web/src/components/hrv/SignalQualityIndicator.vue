<template>
  <div class="flex items-center gap-3" :class="inline ? 'flex-row-reverse text-right' : 'flex-col text-center'">
    <div class="relative shrink-0" :class="inline ? 'size-14' : 'size-24'">
      <svg viewBox="0 0 56 56" class="size-full -rotate-90" fill="none" stroke-width="4" aria-hidden="true">
        <circle cx="28" cy="28" r="25" stroke="var(--line-strong)" />
        <circle
          v-if="level > 0"
          data-testid="signal-level"
          cx="28"
          cy="28"
          r="25"
          pathLength="1"
          stroke="currentColor"
          stroke-linecap="round"
          stroke-dasharray="1"
          class="transition-all duration-500"
          :class="status.tone"
          :stroke-dashoffset="1 - level"
        />
      </svg>
      <span
        class="absolute inset-0 flex items-center justify-center font-semibold text-primary tabular-nums"
        :class="inline ? 'text-sm' : 'text-xl'"
      >
        {{ Math.round(level * 100) }}%
      </span>
    </div>
    <p class="text-sm text-secondary">{{ status.message }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{
  quality: number;
  sensorType: 'ppg' | 'scg';
  /** A small ring beside its message, for a header. */
  inline?: boolean;
}>();

const level = computed(() => Math.min(1, Math.max(0, props.quality)));

const status = computed(() => {
  const isCamera = props.sensorType === 'ppg';
  if (level.value >= 0.85) return { tone: 'text-sage', message: 'Excellent signal' };
  if (level.value >= 0.7) return { tone: 'text-sage', message: 'Good signal' };
  if (level.value >= 0.5) return { tone: 'text-clay', message: 'Fair signal' };
  if (level.value >= 0.3) {
    return { tone: 'text-clay', message: isCamera ? 'Adjust finger position' : 'Hold very still' };
  }
  return { tone: 'text-terracotta', message: isCamera ? 'Poor signal. Check your finger' : 'Too much motion' };
});
</script>
