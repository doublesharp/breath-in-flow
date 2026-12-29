<template>
  <div v-if="valid" class="rhythm-curve">
    <p>{{ round(period) }}s per breath · {{ Number((60 / period).toFixed(1)) }} breaths/min</p>
    <div ref="plot" class="curve-plot">
      <svg viewBox="0 0 320 104" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="rhythm-wash" x1="0%" x2="0%" y1="0%" y2="100%">
            <stop stop-color="#589680" stop-opacity=".42" />
            <stop offset="100%" stop-color="#afc8a7" stop-opacity=".02" />
          </linearGradient>
        </defs>
        <path :d="curve + ' V104 H0 Z'" fill="url(#rhythm-wash)" />
        <path :d="curve" fill="none" stroke="currentColor" stroke-width="2.5" />
        <path :d="'M' + peak + ' 20 V104'" stroke="currentColor" opacity=".5" stroke-dasharray="3 4" />
      </svg>
      <div
        class="peak"
        role="slider"
        tabindex="0"
        aria-label="Inhale duration"
        :aria-valuemin="minimum"
        :aria-valuemax="maximum"
        :aria-valuenow="config.inhaleTime"
        :aria-valuetext="config.inhaleTime + ' seconds in, ' + config.exhaleTime + ' seconds out'"
        :style="{ left: peak / 3.2 + '%' }"
        @pointerdown="capture"
        @pointermove="drag"
        @keydown.left.prevent="balance(config.inhaleTime - 0.5)"
        @keydown.down.prevent="balance(config.inhaleTime - 0.5)"
        @keydown.right.prevent="balance(config.inhaleTime + 0.5)"
        @keydown.up.prevent="balance(config.inhaleTime + 0.5)"
        @keydown.home.prevent="balance(minimum)"
        @keydown.end.prevent="balance(maximum)"
      ></div>
    </div>
    <p class="curve-hint">Drag the peak to balance inhale and exhale.</p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { BreathingConfig } from '@breath-in-flow/shared';

const props = defineProps<{ config: BreathingConfig }>();
const emit = defineEmits<{ balance: [inhale: number, exhale: number] }>();
const plot = ref<HTMLElement>();
const round = (n: number) => Number(n.toFixed(6));
const valid = computed(() => {
  const { inhaleTime, exhaleTime, inhaleHoldTime, exhaleHoldTime } = props.config;
  return (
    [inhaleTime, exhaleTime, inhaleHoldTime, exhaleHoldTime].every((n) => Number.isFinite(n) && n >= 0 && n <= 60) &&
    inhaleTime >= 1 &&
    exhaleTime >= 1
  );
});
const moving = computed(() => round(props.config.inhaleTime + props.config.exhaleTime));
const period = computed(() => moving.value + props.config.inhaleHoldTime + props.config.exhaleHoldTime);
const minimum = computed(() => Math.max(1, round(moving.value - 60)));
const maximum = computed(() => Math.min(60, round(moving.value - 1)));
const peak = computed(() => (320 * props.config.inhaleTime) / period.value);

const curve = computed(() => {
  const a = peak.value;
  const b = a + (320 * props.config.inhaleHoldTime) / period.value;
  const c = 320 - (320 * props.config.exhaleHoldTime) / period.value;
  const mid = (b + c) / 2;
  return `M0 101 C${a / 2} 101 ${a / 2} 20 ${a} 20 H${b} C${mid} 20 ${mid} 101 ${c} 101 H320`;
});

function balance(seconds: number) {
  const inhale = round(Math.min(maximum.value, Math.max(minimum.value, seconds)));
  emit('balance', inhale, round(moving.value - inhale));
}

let grab: { pointerId: number; x: number; inhale: number } | undefined;

function capture(event: PointerEvent) {
  const handle = event.currentTarget as HTMLElement;
  if (grab && grab.pointerId !== event.pointerId && handle.hasPointerCapture(grab.pointerId)) return;
  handle.setPointerCapture(event.pointerId);
  grab = { pointerId: event.pointerId, x: event.clientX, inhale: props.config.inhaleTime };
}

function drag(event: PointerEvent) {
  if (!grab || grab.pointerId !== event.pointerId) return;
  if (!(event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId)) return;
  const bounds = plot.value?.getBoundingClientRect();
  if (!bounds?.width) return;
  // Snap the displacement so a fractional starting rhythm survives an off-center grab.
  const delta = ((event.clientX - grab.x) / bounds.width) * period.value;
  const inhale = grab.inhale + Math.round(delta * 2) / 2;
  if (inhale !== props.config.inhaleTime) balance(inhale);
}
</script>
