<template>
  <section class="chart-card">
    <h3>Breath holds</h3>
    <template v-if="holds.length">
      <table class="hold-summary">
        <thead>
          <tr>
            <th scope="col"><span class="sr-only">Hold</span></th>
            <th scope="col">Average</th>
            <th scope="col">Longest</th>
            <th scope="col">Change</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ type, average, longest, change } in summary" :key="type">
            <th scope="row">
              <svg aria-hidden="true" viewBox="0 0 10 10" :fill="series[type].color">
                <path v-if="type === 'INHALE'" d="M5 .5 9.8 9.2H.2Z" />
                <circle v-else cx="5" cy="5" r="4.5" />
              </svg>
              {{ series[type].label }}
            </th>
            <td>{{ formatDuration(average) }}</td>
            <td>{{ formatDuration(longest) }}</td>
            <td data-testid="hold-change">
              <template v-if="change === undefined"><span aria-label="Not enough holds yet">–</span></template>
              <template v-else-if="change === 0">Steady</template>
              <template v-else>
                <FlowIcon :name="change > 0 ? 'arrow-up-right' : 'arrow-down-right'" />
                <span class="sr-only">{{ change > 0 ? 'Up ' : 'Down ' }}</span>
                {{ formatDuration(Math.abs(change)) }}
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <figure>
        <div class="chart-plot">
          <Line
            :data="chartData"
            :options="chartOptions"
            :plugins="plugins"
            aria-label="Length of each breath hold over time"
          />
        </div>
        <ol aria-label="Breath hold values" class="sr-only">
          <li v-for="(hold, index) in holds" :key="index">
            {{ fullDay.format(hold.date) }} · {{ series[hold.type].label }} hold · {{ formatDuration(hold.duration) }}
          </li>
        </ol>
        <figcaption>
          Holds from {{ sessionsWithHolds }} {{ sessionsWithHolds === 1 ? 'session' : 'sessions' }}. Change compares the
          earliest and latest.
        </figcaption>
      </figure>
    </template>
    <p v-else class="chart-empty">No breath holds in this period.</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Line } from 'vue-chartjs';
import type { ChartData, ChartOptions, Plugin } from 'chart.js';
import { formatDuration, mean, type ExtendedHoldType, type Session } from '@breath-in-flow/shared';
import { isSameDay } from 'date-fns';
import { shortDayFormat } from '../../utils/formatting';
import FlowIcon from '../FlowIcon.vue';
import { paperChartColors as colors } from './chartColors';
import { axisTicks, drawValue, tooltipStyle, useChartMotion, valueAxis } from './paperChart';

const props = defineProps<{ sessions: Session[] }>();

interface Hold {
  date: Date;
  completedAt: Date;
  duration: number;
  type: ExtendedHoldType;
}

// A triangle covers less area than a circle of the same radius, so it is drawn larger.
const series = {
  EXHALE: { label: 'Exhale', color: colors.exhale, pointStyle: 'circle', radius: 5 },
  INHALE: { label: 'Inhale', color: colors.inhale, pointStyle: 'triangle', radius: 7 },
} as const;
// Past this many holds the points touch and the lines alone read better.
const MOST_MARKED_HOLDS = 40;

const fullDay = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const dayAndTime = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const holds = computed<Hold[]>(() =>
  props.sessions
    .flatMap(({ startedAt, sets }) =>
      sets.flatMap(({ extendedHolds }) =>
        extendedHolds.map((hold) => ({
          date: new Date(startedAt),
          completedAt: new Date(hold.completedAt),
          duration: hold.actualDuration,
          type: hold.type,
        }))
      )
    )
    .sort((a, b) => a.date.getTime() - b.date.getTime() || a.completedAt.getTime() - b.completedAt.getTime())
);

const sessionsWithHolds = computed(
  () => props.sessions.filter(({ sets }) => sets.some(({ extendedHolds }) => extendedHolds.length)).length
);

// Inhale and exhale holds differ in length, so each type is only compared with itself.
const summary = computed(() =>
  (['EXHALE', 'INHALE'] as const).flatMap((type) => {
    const durations = holds.value.filter((hold) => hold.type === type).map(({ duration }) => duration);
    if (!durations.length) return [];
    // Compare equally sized, non-overlapping groups of up to three holds.
    const group = Math.min(3, Math.floor(durations.length / 2));
    const difference = mean(durations.slice(-group)) - mean(durations.slice(0, group));
    return [
      {
        type,
        average: mean(durations),
        longest: durations.reduce((max, duration) => Math.max(max, duration)),
        change: group ? Math.sign(difference) * Math.round(Math.abs(difference)) : undefined,
      },
    ];
  })
);

const dateTicks = computed(() => {
  const points = holds.value;
  const last = points.length - 1;
  if (last <= 0 || isSameDay(points[0].date, points[last].date)) return new Set([last]);

  const ticks = new Set([0, last]);
  // Keep a middle date near the center, with room between it and both end labels.
  const middle = points.findIndex(
    ({ date }, index) =>
      index >= last / 3 &&
      index <= (last * 2) / 3 &&
      !isSameDay(date, points[0].date) &&
      !isSameDay(date, points[last].date)
  );
  if (middle !== -1) ticks.add(middle);
  return ticks;
});

const latestHoldIndices = computed(() => {
  const byType: Partial<Record<ExtendedHoldType, number>> = {};
  holds.value.forEach(({ type }, index) => {
    byType[type] = index;
  });
  return summary.value.map(({ type }) => byType[type]!);
});

const hasMinuteHold = computed(() => holds.value.some(({ duration }) => duration >= 59.5));

const latestValues: Plugin<'line'> = {
  id: 'latestValues',
  afterDatasetsDraw(chart) {
    const ends = latestHoldIndices.value.flatMap((index, dataset) => {
      const point = chart.getDatasetMeta(dataset).data[index];
      return point ? [{ x: point.x, y: point.y, text: formatDuration(holds.value[index].duration) }] : [];
    });
    ends.sort((a, b) => a.y - b.y);
    const overlap = ends.length === 2 ? Math.max(0, 16 - (ends[1].y - ends[0].y)) / 2 : 0;
    ends.forEach(({ x, y, text }, index) =>
      drawValue(chart.ctx, text, x + 11, y + (index ? overlap : -overlap), 'left')
    );
  },
};
const plugins = [latestValues];

const chartData = computed<ChartData<'line', (number | null)[]>>(() => {
  const marked = holds.value.length <= MOST_MARKED_HOLDS;
  return {
    labels: holds.value.map(({ date }) => shortDayFormat.format(date)),
    datasets: summary.value.map(({ type }) => ({
      label: series[type].label,
      data: holds.value.map((hold) => (hold.type === type ? hold.duration : null)),
      spanGaps: true,
      cubicInterpolationMode: 'monotone' as const,
      borderColor: series[type].color,
      borderWidth: 2,
      borderJoinStyle: 'round' as const,
      borderCapStyle: 'round' as const,
      pointRadius: marked ? series[type].radius : 0,
      pointHoverRadius: series[type].radius + 2,
      pointStyle: series[type].pointStyle,
      pointBackgroundColor: series[type].color,
      pointHoverBackgroundColor: series[type].color,
      pointBorderColor: colors.card,
      pointHoverBorderColor: colors.card,
      pointBorderWidth: 2,
      pointHoverBorderWidth: 2,
    })),
  };
});

const animation = useChartMotion();
const chartOptions = computed<ChartOptions<'line'>>(() => ({
  responsive: true,
  maintainAspectRatio: false,
  animation: animation.value,
  interaction: { mode: 'nearest', axis: 'x', intersect: false },
  // Room for the latest value at the end of each line.
  layout: { padding: { top: 10, right: hasMinuteHold.value ? 54 : 34 } },
  plugins: {
    tooltip: {
      ...tooltipStyle,
      usePointStyle: true,
      boxPadding: 4,
      callbacks: {
        title: ([item]) => formatDuration(holds.value[item.dataIndex].duration),
        label: ({ dataIndex }) => {
          const { type, completedAt } = holds.value[dataIndex];
          return `${series[type].label} hold · ${dayAndTime.format(completedAt)}`;
        },
      },
    },
  },
  scales: {
    x: {
      afterBuildTicks: (scale) => {
        scale.ticks = scale.ticks.filter(({ value }) => dateTicks.value.has(value));
      },
      border: { color: colors.lineStrong },
      grid: { display: false },
      ticks: { ...axisTicks, align: 'inner' },
    },
    y: {
      ...valueAxis,
      grace: '8%',
      ticks: { ...axisTicks, maxTicksLimit: 5, padding: 8, callback: (value) => `${value}s` },
    },
  },
}));
</script>
