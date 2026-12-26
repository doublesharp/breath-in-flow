<template>
  <dl class="practice-totals">
    <div v-for="{ label, value } in totals" :key="label">
      <dt>{{ label }}</dt>
      <dd>{{ value }}</dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { formatDuration } from '@breath-in-flow/shared';
import { useStorage } from '../composables';

const { stats } = useStorage();

const totals = computed(() => {
  const { totalSessions, totalSets, totalExtendedHolds, avgHoldTime, maxHoldTime } = stats.value;
  const practice = [
    { label: totalSessions === 1 ? 'Session' : 'Sessions', value: totalSessions.toLocaleString() },
    { label: totalSets === 1 ? 'Set' : 'Sets', value: totalSets.toLocaleString() },
  ];
  if (!totalExtendedHolds) return practice;
  return [
    ...practice,
    { label: 'Average hold', value: formatDuration(avgHoldTime) },
    { label: 'Longest hold', value: formatDuration(maxHoldTime) },
  ];
});
</script>
