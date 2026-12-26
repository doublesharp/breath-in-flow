<template>
  <div class="breath-guide" :class="{ 'horizon-guide': horizon }">
    <div v-if="horizon" class="landscape" aria-hidden="true">
      <div class="sun" :style="{ transform: 'translate(-50%, ' + (-50 - 78 * depth) + '%)' }"></div>
    </div>
    <div v-else class="breath-orbit" aria-hidden="true">
      <div
        class="breathing-circle"
        :class="{ 'breathing-circle-paused': phase === 'PAUSED' }"
        :style="{ transform: 'scale(' + visualScale + ')', transition: 'transform 0.1s linear' }"
      >
        <BreathingPressureField :scale="visualScale" :phase="phase" />
      </div>
      <div class="filament silk" :style="layerTransform(-15 + 24 * depth)"></div>
      <div class="filament veil" :style="layerTransform(23 - 25 * depth)"></div>
      <div v-if="totalTime > 0 && isRunning && !focusMode" data-testid="phase-progress-ring" class="phase-track">
        <span v-if="!reduceMotion" :style="{ transform: 'rotate(' + progress * 360 + 'deg)' }"></span>
      </div>
    </div>
    <div class="breath-cue">
      <div role="status" aria-atomic="true" class="phase-pill" :class="phaseColorClass">{{ phaseLabel }}</div>
      <FlowIcon v-if="phase === 'SESSION_COMPLETE'" name="check" data-testid="completion-mark" />
      <div v-else-if="!focusMode && phase !== 'SET_COMPLETE' && phase !== 'IDLE'" data-testid="phase-time">
        {{ displayTime }}
      </div>
      <p class="sr-only">{{ instruction }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { getPhaseInfo, formatTime, type BreathingPhase, type BreathingConfig } from '@breath-in-flow/shared';
import FlowIcon from './FlowIcon.vue';
import BreathingPressureField from './BreathingPressureField.vue';

const props = defineProps<{
  phase: BreathingPhase;
  pausedPhase?: BreathingPhase | null;
  currentTime: number;
  totalTime: number;
  scale: number;
  isRunning: boolean;
  config?: BreathingConfig;
  horizon?: boolean;
  focusMode?: boolean;
}>();

const phaseInfo = computed(() => {
  return getPhaseInfo(props.phase, props.config);
});
// A paused hold says which one it is, to come back to it the same way.
const pausedPhaseLabels: Partial<Record<BreathingPhase, string>> = {
  INHALE_HOLD: 'Inhale hold',
  EXHALE_HOLD: 'Exhale hold',
  EXTENDED_INHALE_HOLD: 'Inhale hold',
  EXTENDED_EXHALE_HOLD: 'Exhale hold',
};
const phaseLabel = computed(() => {
  if (props.phase !== 'PAUSED' || !props.pausedPhase) return phaseInfo.value.label;
  const label = pausedPhaseLabels[props.pausedPhase] ?? getPhaseInfo(props.pausedPhase).label;
  return `${label}\nPaused`;
});
// Only a timed extended hold has a total time; a tolerance hold counts up.
const instruction = computed(() =>
  props.phase.startsWith('EXTENDED_') && props.totalTime > 0 ? 'Hold for the timer' : phaseInfo.value.instruction
);
const displayTime = computed(() => formatTime(props.totalTime > 0 ? props.currentTime : Math.round(props.currentTime)));
const motionQuery = typeof window === 'undefined' ? null : window.matchMedia?.('(prefers-reduced-motion: reduce)');
const reduceMotion = ref(motionQuery?.matches ?? false);
const visualScale = ref(props.scale);

const updateVisualScale = () => {
  if (!reduceMotion.value && props.phase !== 'PAUSED') visualScale.value = props.scale;
};
const handleMotionPreference = (event: MediaQueryListEvent) => {
  reduceMotion.value = event.matches;
  if (!event.matches) updateVisualScale();
};
onMounted(() => motionQuery?.addEventListener('change', handleMotionPreference));
onBeforeUnmount(() => motionQuery?.removeEventListener('change', handleMotionPreference));
watch([() => props.scale, () => props.phase], updateVisualScale);

// The timer already applies sine easing. Interpolate one tick with transforms only.
const depth = computed(() => Math.max(0, Math.min(1, (visualScale.value - 0.6) / 0.4)));
const progress = computed(() => Math.min(1, Math.max(0, 1 - props.currentTime / props.totalTime)));
const layerTransform = (degrees: number) => ({
  transform: `rotate(${degrees}deg) scale(${0.81 + 0.21 * depth.value})`,
});

const phaseColorClass = computed(() => {
  switch (props.phase) {
    case 'INHALE':
    case 'SET_COMPLETE':
    case 'SESSION_COMPLETE':
      return 'phase-pill-sage';
    case 'INHALE_HOLD':
    case 'EXHALE_HOLD':
    case 'EXTENDED_INHALE_HOLD':
    case 'EXTENDED_EXHALE_HOLD':
      return 'phase-pill-clay';
    case 'EXHALE':
    case 'SET_REST':
      return 'phase-pill-sand';
    case 'PAUSED':
      return 'phase-pill-paused';
    default:
      return '';
  }
});
</script>
