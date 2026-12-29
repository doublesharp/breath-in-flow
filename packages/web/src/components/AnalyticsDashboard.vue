<template>
  <div class="analytics">
    <div class="page-heading"><h2 class="page-title">Analytics</h2></div>

    <template v-if="completedSessions.length">
      <h3 class="flow-kicker mt-3 mb-4">All time</h3>
      <PracticeTotals />

      <div class="analytics-range">
        <h3 id="analytics-range" class="flow-kicker">Trends</h3>
        <div v-if="ranges.length > 1" class="duration-strip" role="group" aria-labelledby="analytics-range">
          <button
            v-for="range in ranges"
            :key="range.weeks"
            type="button"
            :aria-pressed="weeks === range.weeks"
            @click="chosenWeeks = range.weeks"
          >
            {{ range.label }}
          </button>
        </div>
      </div>
      <div class="analytics-charts">
        <SessionsPerWeekChart :sessions="completedSessions" :weeks="weeks" />
        <HoldTimeChart v-if="stats.totalExtendedHolds" :sessions="sessionsInRange" />
      </div>
    </template>
    <section v-else class="empty-state">
      <FlowIcon name="chart-spline" />
      <h3>Your charts start with one practice</h3>
      <p>Finish a session to see your weekly rhythm and breath holds here.</p>
      <button type="button" class="btn-primary" @click="emit('practice')">Start a practice</button>
    </section>

    <component :is="WearableInsights" v-if="WearableInsights" />
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue';
import { addWeeks, differenceInCalendarWeeks, startOfWeek, subWeeks } from 'date-fns';
import { useStorage } from '../composables';
import { useLocalDay } from '../composables/useLocalDay';
import { MONDAY_WEEK_OPTIONS } from '../utils/formatting';
import FlowIcon from './FlowIcon.vue';
import PracticeTotals from './PracticeTotals.vue';
import HoldTimeChart from './charts/HoldTimeChart.vue';
import SessionsPerWeekChart from './charts/SessionsPerWeekChart.vue';

const emit = defineEmits<{ practice: [] }>();

// Keep the wearable demo out of builds that don't enable it.
const WearableInsights =
  import.meta.env.VITE_WEARABLES === 'true' ? defineAsyncComponent(() => import('./WearableInsights.vue')) : null;

const RANGES = [
  { weeks: 4, label: '4 weeks' },
  { weeks: 8, label: '8 weeks' },
  { weeks: 12, label: '12 weeks' },
  { weeks: 52, label: '1 year' },
];

const { getAllSessions, stats } = useStorage();
const localDay = useLocalDay();
const completedSessions = computed(() => getAllSessions().filter(({ status }) => status === 'COMPLETED'));

// A range is only offered once there is history the shorter ones leave out.
const ranges = computed(() => {
  let first = Infinity;
  for (const { startedAt } of completedSessions.value) {
    const time = +new Date(startedAt);
    if (time < first) first = time;
  }
  const weeksOfHistory = differenceInCalendarWeeks(localDay.value, first, MONDAY_WEEK_OPTIONS) + 1;
  return RANGES.filter((_, index) => !index || RANGES[index - 1].weeks < weeksOfHistory);
});
const chosenWeeks = ref(8);
const weeks = computed(() => Math.min(chosenWeeks.value, ranges.value[ranges.value.length - 1].weeks));
const sessionsInRange = computed(() => {
  const end = addWeeks(startOfWeek(localDay.value, MONDAY_WEEK_OPTIONS), 1);
  const start = subWeeks(end, weeks.value);
  return completedSessions.value.filter(({ startedAt }) => startedAt >= start && startedAt < end);
});
</script>
