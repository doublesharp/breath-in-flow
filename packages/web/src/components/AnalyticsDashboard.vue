<template>
  <div class="analytics animate-fade-in">
    <p class="flow-kicker">All time</p>
    <h2 class="page-title">Analytics</h2>

    <template v-if="completedSessions.length">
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

    <section v-if="recentSessions.length" class="recent-sessions">
      <h3 class="flow-kicker">Recent sessions</h3>
      <ul>
        <li v-for="session in recentSessions" :key="session.id" class="journal-entry">
          <div>
            <p class="font-semibold text-primary wrap-anywhere">{{ session.configSnapshot.name }}</p>
            <p class="text-sm text-muted">{{ formatSessionDate(session.startedAt) }}</p>
            <SessionStatusBadge v-if="session.status !== 'COMPLETED'" :status="session.status" />
          </div>
          <div class="journal-pattern">
            <span>{{ formatSessionPattern(session.configSnapshot) }}</span>
            <span>{{ session.completedSets }} {{ session.completedSets === 1 ? 'set' : 'sets' }}</span>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue';
import { differenceInCalendarWeeks, startOfWeek, subWeeks } from 'date-fns';
import { useStorage } from '../composables';
import { formatSessionDate, formatSessionPattern } from '../utils/practiceSummary';
import FlowIcon from './FlowIcon.vue';
import PracticeTotals from './PracticeTotals.vue';
import SessionStatusBadge from './SessionStatusBadge.vue';
import HoldTimeChart from './charts/HoldTimeChart.vue';
import SessionsPerWeekChart from './charts/SessionsPerWeekChart.vue';

const emit = defineEmits<{ practice: [] }>();

// Wearables need a server for sign-in, so a build leaves the code out unless it asks for it.
const WearableInsights =
  import.meta.env.VITE_WEARABLES === 'true' ? defineAsyncComponent(() => import('./WearableInsights.vue')) : null;

const RANGES = [
  { weeks: 4, label: '4 weeks' },
  { weeks: 8, label: '8 weeks' },
  { weeks: 12, label: '12 weeks' },
  { weeks: 52, label: '1 year' },
];
const MONDAY = { weekStartsOn: 1 } as const;

const { getAllSessions, stats } = useStorage();
const sessions = computed(() => getAllSessions());
const recentSessions = computed(() => sessions.value.slice(0, 5));
const completedSessions = computed(() => sessions.value.filter(({ status }) => status === 'COMPLETED'));

// A range is only offered once there is history the shorter ones leave out.
const ranges = computed(() => {
  const first = Math.min(...completedSessions.value.map(({ startedAt }) => +new Date(startedAt)));
  const weeksOfHistory = differenceInCalendarWeeks(new Date(), first, MONDAY) + 1;
  return RANGES.filter((_, index) => !index || RANGES[index - 1].weeks < weeksOfHistory);
});
const chosenWeeks = ref(8);
const weeks = computed(() => Math.min(chosenWeeks.value, ranges.value[ranges.value.length - 1].weeks));
const sessionsInRange = computed(() => {
  const start = startOfWeek(subWeeks(new Date(), weeks.value - 1), MONDAY);
  return completedSessions.value.filter(({ startedAt }) => new Date(startedAt) >= start);
});
</script>
