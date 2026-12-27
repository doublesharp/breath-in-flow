<template>
  <div v-if="measurements.length === 0" class="chart-card" data-testid="trends-empty">
    <h3>Your pulse trends start here</h3>
    <p class="chart-summary">
      Take a 2-minute Quick Check to record your first reading. Repeat it under similar conditions to see how your pulse
      variability changes over time.
    </p>
    <slot name="empty-action" />
  </div>
  <div v-else class="hrv-trends space-y-4">
    <div class="duration-strip !mt-0" role="group" aria-label="Trend range" data-testid="time-range-selector">
      <button
        v-for="range in timeRanges"
        :key="range.days"
        type="button"
        :data-testid="`range-btn-${range.days}`"
        :aria-pressed="selectedDays === range.days"
        @click="selectedDays = range.days"
      >
        {{ range.label }}
      </button>
    </div>

    <div class="space-y-1.5 text-sm text-muted">
      <p data-testid="comparison-guidance">
        Compare readings collected with the same protocol, duration, sensor, and conditions.
      </p>
      <p v-if="hasSeparatedAlgorithmVersions" data-testid="algorithm-version-notice">
        Readings with a different pulse-timing version are kept separate when the calculation changes.
        <span v-if="hasSeparatedPulse">Average pulse trends also start fresh with the new sensor timing.</span>
      </p>
    </div>

    <div class="grid gap-4 lg:grid-cols-2">
      <TrendChart v-for="{ points, ...chart } in charts" :key="chart.id" v-bind="chart" :points="inRange(points)" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import TrendChart from './TrendChart.vue';
import type { HrvMeasurement } from '../composables/useHrvStorage';
import {
  getLatestComparableMeasurements,
  hasDifferentAlgorithmVersionMeasurements,
  measurementTypeNames,
} from '../utils/measurementTrends';

const props = withDefaults(defineProps<{ measurements: HrvMeasurement[]; days?: number }>(), { days: 30 });

const ALL_READINGS = 0;
const timeRanges = [
  { label: '7 days', days: 7 },
  { label: '30 days', days: 30 },
  { label: '90 days', days: 90 },
  { label: 'All', days: ALL_READINGS },
];
const selectedDays = ref(props.days);

interface Reading {
  id: string;
  date: Date;
  value: number;
  /** Readings in one chart all share a protocol. */
  protocol: string;
}

const rangeStart = computed(() => {
  if (selectedDays.value === ALL_READINGS) return null;
  const start = new Date();
  start.setDate(start.getDate() - selectedDays.value);
  return start;
});
const isInRange = (date: Date) => rangeStart.value === null || date >= rangeStart.value;
const inRange = (points: Reading[]) => points.filter((point) => isInRange(point.date));

function readings(measurements: HrvMeasurement[], value: (measurement: HrvMeasurement) => number | null): Reading[] {
  return measurements.flatMap((measurement) => {
    const reading = value(measurement);
    return reading === null
      ? []
      : [
          {
            id: measurement.id,
            date: new Date(measurement.completedAt),
            value: reading,
            protocol: measurementTypeNames[measurement.type],
          },
        ];
  });
}
const rmssd = (measurement: HrvMeasurement) => measurement.analysis.timeDomain.rmssd;
const lfShare = ({ analysis }: HrvMeasurement) =>
  analysis.frequencyDomain.available ? analysis.frequencyDomain.value.lfPowerNorm : null;

// A chart appears once its first reading exists, so nobody sees a box they can't fill.
const charts = computed(() => {
  const latestRmssd = getLatestComparableMeasurements(props.measurements, 'rmssd');
  const morningRmssd = getLatestComparableMeasurements(props.measurements, 'rmssd', 'morning-readiness');
  return [
    {
      id: 'rmssd',
      title: 'RMSSD',
      unit: 'ms',
      points: readings(latestRmssd, rmssd),
    },
    {
      id: 'hr',
      title: 'Average pulse',
      unit: 'BPM',
      points: readings(
        getLatestComparableMeasurements(props.measurements, 'average-pulse'),
        ({ analysis }) => analysis.timeDomain.meanHR
      ),
    },
    {
      id: 'readiness',
      title: 'Morning Readiness RMSSD',
      unit: 'ms',
      // After a morning reading, the first chart already shows this series.
      points: latestRmssd[0]?.type === 'morning-readiness' ? [] : readings(morningRmssd, rmssd),
    },
    {
      id: 'lf-power',
      title: 'LF share',
      unit: '%',
      decimals: 1,
      points: readings(getLatestComparableMeasurements(props.measurements, 'frequency-domain'), lfShare),
    },
  ].filter((chart) => chart.points.length > 0);
});

const shownMeasurements = computed(() =>
  props.measurements.filter((measurement) => isInRange(measurement.completedAt))
);
const hasSeparatedPulse = computed(() =>
  hasDifferentAlgorithmVersionMeasurements(shownMeasurements.value, 'average-pulse')
);
const hasSeparatedAlgorithmVersions = computed(() => {
  const shown = shownMeasurements.value;
  return (
    hasSeparatedPulse.value ||
    hasDifferentAlgorithmVersionMeasurements(shown, 'rmssd') ||
    hasDifferentAlgorithmVersionMeasurements(shown, 'frequency-domain') ||
    hasDifferentAlgorithmVersionMeasurements(shown, 'rmssd', 'morning-readiness')
  );
});
</script>
