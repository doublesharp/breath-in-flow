<!-- A number to type, or to step with buttons large enough for a thumb. -->
<template>
  <div>
    <label :for="id" class="form-label">{{ label }}</label>
    <div class="step-control">
      <button type="button" :aria-label="'Decrease ' + label" :disabled="value <= min" @click="step(-1)">
        <FlowIcon name="minus" />
      </button>
      <input
        :id="id"
        v-model.number="value"
        type="number"
        :min="min"
        :max="max"
        :step="fractions ? 'any' : 1"
        :inputmode="fractions ? 'decimal' : 'numeric'"
        enterkeyhint="done"
        :aria-describedby="hint ? `${id}-hint` : undefined"
        class="form-input"
      />
      <button type="button" :aria-label="'Increase ' + label" :disabled="value >= max" @click="step(1)">
        <FlowIcon name="plus" />
      </button>
    </div>
    <p v-if="hint" :id="`${id}-hint`" class="step-hint">{{ hint }}</p>
  </div>
</template>

<script setup lang="ts">
import FlowIcon from './FlowIcon.vue';

const {
  min,
  max,
  by = 1,
} = defineProps<{
  id: string;
  label: string;
  min: number;
  max: number;
  by?: number;
  fractions?: boolean;
  hint?: string;
}>();
const value = defineModel<number>({ required: true });

// Steps land on round numbers: from 12, a step of five goes to 10 or 15.
function step(direction: 1 | -1) {
  const steps = value.value / by;
  const next = direction > 0 ? Math.floor(steps) + 1 : Math.ceil(steps) - 1;
  value.value = Number.isFinite(value.value) ? Math.min(max, Math.max(min, next * by)) : min;
}
</script>
