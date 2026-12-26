<template>
  <dl class="session-totals">
    <div v-for="{ label, value } in totals" :key="label">
      <dt>{{ label }}</dt>
      <dd>{{ value }}</dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { BreathingConfig, SessionSet } from '@breath-in-flow/shared';
import { sessionTotals } from '../utils/practiceSummary';

const props = defineProps<{ sets: SessionSet[]; config: BreathingConfig }>();
const totals = computed(() => sessionTotals(props.sets, props.config));
</script>
