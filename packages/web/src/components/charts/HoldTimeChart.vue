<template>
  <div class="card-solid flex h-full min-w-0 flex-col">
    <div class="mb-4 flex min-h-[44px] flex-wrap items-center justify-between gap-3">
      <h3 class="text-lg font-semibold text-primary">{{ title }}</h3>
      <div v-if="trends.length" class="flex flex-wrap items-center gap-2">
        <span
          v-for="{ type, change } in trends"
          :key="type"
          data-testid="hold-trend"
          title="Change from the first holds to the latest"
          :class="[
            'inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm font-medium',
            change > 0
              ? 'bg-sage/12 text-sage'
              : change < 0
                ? 'bg-terracotta/12 text-danger'
                : 'bg-surface-raised text-muted',
          ]"
        >
          {{ holdTypeLabel[type] }}
          <svg
            class="size-3.5 shrink-0"
            role="img"
            :aria-label="change > 0 ? 'Increase' : change < 0 ? 'Decrease' : 'No change'"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path
              :d="change > 0 ? 'M12 20V4m-6 6 6-6 6 6' : change < 0 ? 'M12 4v16m-6-6 6 6 6-6' : 'M4 12h16m-6-6 6 6-6 6'"
            />
          </svg>
          {{ Math.abs(change).toFixed(1) }}s
        </span>
      </div>
    </div>

    <figure v-if="chartData">
      <div class="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <span class="inline-flex items-center gap-1.5">
          <span aria-hidden="true" class="size-2.5 rounded-full bg-sand"></span>
          Exhale hold
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span aria-hidden="true" class="size-2.5 bg-clay [clip-path:polygon(50%_0,100%_100%,0_100%)]"></span>
          Inhale hold
        </span>
      </div>
      <div class="h-64 rounded-xl bg-surface-inset p-2">
        <Line :data="chartData" :options="chartOptions" aria-label="Breath hold progress" />
      </div>
      <ol aria-label="Extended hold values" class="sr-only">
        <li v-for="(hold, index) in holdData" :key="index">
          {{ format(hold.date, 'MMM d, yyyy') }} · {{ holdTypeLabel[hold.type] }} hold ·
          {{ Math.round(hold.duration) }} seconds
        </li>
      </ol>
      <figcaption class="mt-2 text-xs text-muted">Extended holds by session date</figcaption>
    </figure>
    <div v-else class="flex h-64 shrink-0 items-center justify-center rounded-xl bg-surface-inset p-2 text-muted">
      <p>No hold data available</p>
    </div>

    <!-- Stats Summary -->
    <div v-if="holdData.length" class="mt-auto grid grid-cols-3 gap-3 pt-4">
      <div class="bg-surface-inset rounded-lg p-2 sm:p-3 text-center">
        <div class="text-xs text-muted uppercase tracking-wider">Average</div>
        <div class="text-lg font-semibold tabular-nums text-primary mt-1">
          {{ formatDuration(averageHold) }}
        </div>
      </div>
      <div class="bg-surface-inset rounded-lg p-2 sm:p-3 text-center">
        <div class="text-xs text-muted uppercase tracking-wider">Best</div>
        <div class="text-lg font-semibold tabular-nums text-primary mt-1">
          {{ formatDuration(maxHold) }}
        </div>
      </div>
      <div class="bg-surface-inset rounded-lg p-2 sm:p-3 text-center">
        <div class="text-xs text-muted uppercase tracking-wider">Sessions</div>
        <div class="text-lg font-semibold tabular-nums text-primary mt-1">
          {{ sessionsWithHolds }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Line } from 'vue-chartjs';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler,
  type ChartData,
  type ChartOptions,
} from 'chart.js';
import { formatDuration, type ExtendedHoldType, type Session } from '@breath-in-flow/shared';
import { chartColors } from './chartColors';
import { format, isSameDay } from 'date-fns';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend, Filler);

const props = withDefaults(
  defineProps<{
    title?: string;
    sessions: Session[];
  }>(),
  {
    title: 'Breath Hold Progress',
  }
);

// Extract hold times from sessions
interface HoldDataPoint {
  date: Date;
  completedAt: Date;
  duration: number;
  type: ExtendedHoldType;
  numberInSession: number;
}

const holdTypeLabel = { INHALE: 'Inhale', EXHALE: 'Exhale' };

const holdData = computed<HoldDataPoint[]>(() => {
  const points: HoldDataPoint[] = [];

  props.sessions.forEach((session) => {
    const date = new Date(session.startedAt);
    let numberInSession = 0;
    session.sets.forEach((set) => {
      set.extendedHolds.forEach((hold) => {
        points.push({
          date,
          completedAt: new Date(hold.completedAt),
          duration: hold.actualDuration,
          type: hold.type,
          numberInSession: ++numberInSession,
        });
      });
    });
  });

  return points.sort(
    (a, b) => a.date.getTime() - b.date.getTime() || a.completedAt.getTime() - b.completedAt.getTime()
  );
});

const sessionsWithHolds = computed(
  () => props.sessions.filter(({ sets }) => sets.some(({ extendedHolds }) => extendedHolds.length)).length
);

const dateTicks = computed(() => {
  const points = holdData.value;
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

const averageHold = computed(() => {
  if (!holdData.value.length) return 0;
  return holdData.value.reduce((sum, h) => sum + h.duration, 0) / holdData.value.length;
});

const maxHold = computed(() => {
  if (!holdData.value.length) return 0;
  return Math.max(...holdData.value.map((h) => h.duration));
});

// Inhale and exhale holds differ in length, so each type only compares with itself.
const trends = computed(() =>
  (['EXHALE', 'INHALE'] as const).flatMap((type) => {
    const durations = holdData.value.filter((hold) => hold.type === type).map((hold) => hold.duration);
    if (durations.length < 2) return [];

    // Compare equally sized, non-overlapping groups of up to three holds.
    const groupSize = Math.min(3, Math.floor(durations.length / 2));
    const average = (group: number[]) => group.reduce((sum, duration) => sum + duration, 0) / groupSize;
    return [{ type, change: average(durations.slice(-groupSize)) - average(durations.slice(0, groupSize)) }];
  })
);

const chartData = computed<ChartData<'line'> | null>(() => {
  if (!holdData.value.length) return null;

  const labels = holdData.value.map((hold) => format(hold.date, 'MMM d'));
  const data = holdData.value.map((h) => h.duration);

  return {
    labels,
    datasets: [
      {
        label: 'Hold Duration (seconds)',
        data,
        borderColor: chartColors.sage,
        backgroundColor: `${chartColors.sage}1a`,
        fill: true,
        tension: 0.4,
        pointRadius: 6,
        pointHoverRadius: 8,
        pointBackgroundColor: holdData.value.map((h) => (h.type === 'INHALE' ? chartColors.clay : chartColors.sand)),
        pointStyle: holdData.value.map((h) => (h.type === 'INHALE' ? 'triangle' : 'circle')),
        pointBorderColor: chartColors.inset,
        pointBorderWidth: 2,
      },
    ],
  };
});

const chartOptions = computed<ChartOptions<'line'>>(() => ({
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: {
      display: false,
    },
    tooltip: {
      backgroundColor: chartColors.inset,
      titleColor: chartColors.primary,
      bodyColor: chartColors.secondary,
      borderColor: chartColors.lineStrong,
      borderWidth: 1,
      padding: 12,
      callbacks: {
        title: ([item]) => {
          const hold = holdData.value[item.dataIndex];
          return `${format(hold.date, 'MMM d, yyyy')} · Hold #${hold.numberInSession}`;
        },
        label: (context) => {
          const hold = holdData.value[context.dataIndex];
          return [
            `${holdTypeLabel[hold.type]} hold: ${formatDuration(hold.duration)}`,
            format(hold.completedAt, 'h:mm a'),
          ];
        },
      },
    },
  },
  scales: {
    x: {
      afterBuildTicks: (scale) => {
        scale.ticks = scale.ticks.filter(({ value }) => dateTicks.value.has(value));
      },
      grid: {
        display: false,
      },
      ticks: {
        color: chartColors.secondary,
        align: 'inner',
        autoSkip: false,
        maxRotation: 0,
      },
    },
    y: {
      min: 0,
      grid: {
        color: chartColors.lineSubtle,
      },
      ticks: {
        color: chartColors.secondary,
        callback: (value) => `${value}s`,
      },
    },
  },
}));
</script>
