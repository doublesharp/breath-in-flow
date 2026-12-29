<template>
  <section class="chart-card">
    <h3>Sessions per week</h3>
    <p class="chart-summary">
      <b>{{ thisWeek }}</b> this week · <b>{{ average.toFixed(1) }}</b> a week on average
    </p>
    <div class="chart-plot">
      <Bar :data="chartData" :options="chartOptions" :plugins="plugins" aria-label="Sessions per week" />
    </div>
    <ol aria-label="Sessions each week" class="sr-only">
      <li v-for="week in weekly" :key="week.label">{{ week.label }}: {{ countLabel(week.count) }}</li>
    </ol>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Bar } from 'vue-chartjs';
import type { ChartData, ChartOptions, Plugin } from 'chart.js';
import type { Session } from '@breath-in-flow/shared';
import { differenceInCalendarWeeks, startOfWeek, subWeeks } from 'date-fns';
import { useLocalDay } from '../../composables/useLocalDay';
import { MONDAY_WEEK_OPTIONS, pluralize, shortDayFormat } from '../../utils/formatting';
import { paperChartColors as colors } from './chartColors';
import { axisTicks, drawValue, tooltipStyle, useChartMotion, valueAxis } from './paperChart';

const props = withDefaults(defineProps<{ sessions: Session[]; weeks?: number }>(), { weeks: 8 });

// More bars than this leave no room for a number above each one.
const MOST_LABELED_WEEKS = 12;

const countLabel = (count: number) => pluralize(count, 'session');

const localDay = useLocalDay();
const sessionAges = computed(() => {
  const now = localDay.value;
  return props.sessions.map(({ startedAt }) =>
    differenceInCalendarWeeks(now, new Date(startedAt), MONDAY_WEEK_OPTIONS)
  );
});

const weekly = computed(() => {
  const counts = new Array<number>(props.weeks).fill(0);
  for (const age of sessionAges.value) if (age >= 0 && age < props.weeks) counts[props.weeks - 1 - age]++;

  const now = localDay.value;
  return counts.map((count, index) => {
    const age = props.weeks - 1 - index;
    return {
      count,
      label: age ? shortDayFormat.format(startOfWeek(subWeeks(now, age), MONDAY_WEEK_OPTIONS)) : 'This week',
    };
  });
});

const thisWeek = computed(() => weekly.value[weekly.value.length - 1].count);

// Weeks before the first session aren't missed weeks.
const average = computed(() => {
  const oldest = sessionAges.value.reduce((max, age) => Math.max(max, age), 0);
  const weeksOfPractice = Math.min(props.weeks, oldest + 1);
  return weekly.value.reduce((sum, { count }) => sum + count, 0) / weeksOfPractice;
});

const labeled = computed(() => props.weeks <= MOST_LABELED_WEEKS);

const barValues: Plugin<'bar'> = {
  id: 'barValues',
  afterDatasetsDraw(chart) {
    if (!labeled.value) return;
    chart.getDatasetMeta(0).data.forEach(({ x, y }, index) => {
      const count = weekly.value[index]?.count;
      if (count) drawValue(chart.ctx, String(count), x, y - 11, 'center');
    });
  },
};
const plugins = [barValues];

const chartData = computed<ChartData<'bar'>>(() => ({
  labels: weekly.value.map(({ label }) => label),
  datasets: [
    {
      label: 'Sessions',
      data: weekly.value.map(({ count }) => count),
      backgroundColor: weekly.value.map((_, index) => (index === props.weeks - 1 ? colors.sage : colors.quiet)),
      hoverBackgroundColor: colors.primary,
      borderRadius: { topLeft: 4, topRight: 4 },
      maxBarThickness: 24,
    },
  ],
}));

const animation = useChartMotion();
const chartOptions = computed<ChartOptions<'bar'>>(() => ({
  responsive: true,
  maintainAspectRatio: false,
  animation: animation.value,
  // A bar's whole column responds, so a thin one is as easy to tap.
  interaction: { mode: 'index', intersect: false },
  layout: { padding: { top: labeled.value ? 22 : 4 } },
  plugins: {
    tooltip: {
      ...tooltipStyle,
      displayColors: false,
      callbacks: {
        title: ([item]) => countLabel(item.parsed.y ?? 0),
        label: ({ label }) => (label === 'This week' ? label : `Week of ${label}`),
      },
    },
  },
  scales: {
    x: {
      afterBuildTicks: (scale) => {
        const last = scale.ticks.length - 1;
        if (last < 1) return;
        // Reserve enough full bar slots for the longer current-week label.
        const weeksPerLabel = Math.ceil((scale.ticks.length * 64) / Math.max(1, scale.maxWidth));
        const intervals = Math.max(1, Math.floor(last / weeksPerLabel));
        scale.ticks = Array.from(
          { length: intervals + 1 },
          (_, index) => scale.ticks[Math.round((last * index) / intervals)]
        );
      },
      border: { color: colors.lineStrong },
      grid: { display: false },
      ticks: axisTicks,
    },
    y: {
      ...valueAxis,
      display: !labeled.value,
      ticks: { ...axisTicks, precision: 0, maxTicksLimit: 5, padding: 8 },
    },
  },
}));
</script>
