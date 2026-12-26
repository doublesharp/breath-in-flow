<template>
  <details v-if="routine" data-testid="routine-shortcuts" class="goal-suggestion">
    <summary>Recommended · {{ routine.config.name }}</summary>
    <div>
      <button data-testid="start-recommended" class="btn-secondary" @click="emit('start', presetConfig(routine))">
        Start {{ getPracticeSummary(routine.config)?.duration }}
      </button>
      <button data-testid="adjust-recommended" class="btn-ghost" @click="emit('adjust', presetConfig(routine))">
        Adjust
      </button>
    </div>
  </details>
  <section v-else class="pulse-suggestion" aria-labelledby="pulse-suggestion-title">
    <p id="pulse-suggestion-title" class="flow-kicker">Recommended for you</p>
    <button type="button" data-testid="open-lab" class="choice-row" @click="emit('openLab')">
      <FlowIcon name="activity" />
      <span>
        <b>Quick Check</b>
        <span>Your pulse and how much it varies</span>
      </span>
      <span>2 min</span>
      <FlowIcon name="chevron-right" />
    </button>
  </section>
</template>

<script setup lang="ts">
import type { BreathingConfig } from '@breath-in-flow/shared';
import FlowIcon from './FlowIcon.vue';
import { getPracticeSummary } from '@/utils/practiceSummary';
import { presetConfig, type GuidedPreset } from '@/data/guidedPresets';

// The routine that suits the chosen goal. Exploring pulse variability has none, so it offers a reading instead.
defineProps<{ routine?: GuidedPreset }>();
const emit = defineEmits<{
  start: [config: BreathingConfig];
  adjust: [config: BreathingConfig];
  openLab: [];
}>();
</script>
