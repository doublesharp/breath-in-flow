<template>
  <ul class="grid gap-3 sm:grid-cols-2" data-testid="lab-insights">
    <li
      v-for="insight in insights"
      :key="insight.id"
      :data-testid="`insight-card-${insight.id}`"
      class="flex gap-3 rounded-xl border border-line-subtle bg-surface-inset p-4 text-sm only:col-span-full"
    >
      <FlowIcon :name="insight.icon" class="shrink-0 text-muted" />
      <div>
        <h3 class="font-semibold text-primary">{{ insight.title }}</h3>
        <p class="mt-0.5 text-secondary">{{ insight.message }}</p>
      </div>
    </li>
  </ul>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import FlowIcon from './FlowIcon.vue';
import { useLocalDay } from '../composables/useLocalDay';
import type { HrvMeasurement } from '../composables/useHrvStorage';
import { formatLocalDate } from '../utils/localDate';
import { buildWithinPersonInsights } from '../utils/measurementTrends';

const props = defineProps<{ measurements: HrvMeasurement[] }>();
const localDay = useLocalDay();

// Neither direction is good or bad on its own, so all three look the same apart from the arrow.
const directionIcons = { higher: 'arrow-up-right', lower: 'arrow-down-right', similar: 'arrow-right' };

const insights = computed(() => {
  const cards = buildWithinPersonInsights(props.measurements).map(({ id, title, message, direction }) => ({
    id: id as string,
    title,
    message,
    icon: directionIcons[direction],
  }));
  if (cards.length === 0) {
    cards.push({
      id: 'getting-started',
      title: 'Getting started',
      message:
        'After three comparable readings, you’ll see how your latest eligible RMSSD compares with your earlier average.',
      icon: 'activity',
    });
  }

  const streak = measurementStreak();
  if (streak >= 2) {
    cards.push({
      id: 'measurement-streak',
      title: 'Measurement streak',
      message: `You've taken a reading ${streak} days in a row.`,
      icon: 'check',
    });
  }
  return cards;
});

/** Days in a row with a reading. The streak lasts until a day is missed, so today may still be open. */
function measurementStreak(): number {
  const days = new Set(props.measurements.map((measurement) => formatLocalDate(measurement.completedAt)));
  const day = new Date(localDay.value.getTime());
  if (!days.has(formatLocalDate(day))) day.setDate(day.getDate() - 1);
  let streak = 0;
  while (days.has(formatLocalDate(day))) {
    streak += 1;
    day.setDate(day.getDate() - 1);
  }
  return streak;
}
</script>
