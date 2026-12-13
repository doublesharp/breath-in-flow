<template>
  <span class="preview-cue">
    <span role="status">{{ timer.phaseInfo.value.label }}</span>
    {{ timer.displayTime.value }}
  </span>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount } from 'vue';
import type { BreathingConfig, BreathingPhase, TimerState } from '@breath-in-flow/shared';
import { useBreathingTimer } from '../composables/useBreathingTimer';
import { useAppLifecycle } from '../composables/useAppLifecycle';
import { soundService } from '../services/soundService';
import { ttsService } from '../services/ttsService';

const props = defineProps<{ config: BreathingConfig }>();
const emit = defineEmits<{ phase: [phase: BreathingPhase, state: TimerState]; finish: [] }>();
const finish = () => emit('finish');
// Only the ordinary breath is auditioned. There is no session or storage writer.
const timer = useBreathingTimer(
  { ...props.config, repetitions: 1, targetSets: 1, extendedHoldEnabled: false, secondExtendedHoldEnabled: false },
  { onPhaseChange: (phase, state) => emit('phase', phase, state), onSessionComplete: finish }
);
useAppLifecycle({ onInactive: finish, onActive: () => {} });
onMounted(() => {
  ttsService.stop();
  timer.start();
});
onBeforeUnmount(() => {
  timer.stop();
  ttsService.stop();
  soundService.setEnabled(false);
});
</script>
