<template>
  <div class="chart-card">
    <div class="flex items-center justify-between mb-4">
      <h3>{{ title }}</h3>
      <div v-if="reduction !== null" class="flex items-center gap-2">
        <span
          :class="[
            'px-3 py-1 rounded-full text-sm font-medium',
            reduction > 0
              ? 'bg-sage/12 text-sage'
              : reduction < 0
                ? 'bg-terracotta/12 text-danger'
                : 'bg-surface-raised text-muted',
          ]"
        >
          {{ reduction > 0 ? '↓' : reduction < 0 ? '↑' : '→' }}
          {{ Math.abs(reduction).toFixed(1) }}%
        </span>
      </div>
    </div>

    <div class="h-64">
      <Line v-if="chartData" :data="chartData" :options="chartOptions" />
      <div v-else class="h-full flex items-center justify-center text-muted">
        <p>No data available</p>
      </div>
    </div>

    <div class="mt-4 flex flex-wrap gap-4 text-sm">
      <div v-for="phase in phases" :key="phase.label" class="flex items-center gap-2">
        <span class="w-3 h-3 rounded-full" :style="{ backgroundColor: phase.borderColor }"></span>
        <span class="text-muted">{{ phase.label }}</span>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { Chart, Filler, type ChartData, type ChartOptions } from 'chart.js';

Chart.register(Filler);
</script>

<script setup lang="ts">
import { computed } from 'vue';
import { Line } from 'vue-chartjs';
import { shortTimeFormat } from '../../utils/formatting';
import type { StressDataPoint } from '../../services/wearables/types';
import { tooltipStyle, useChartMotion } from './paperChart';

const props = withDefaults(
  defineProps<{
    title?: string;
    preData?: StressDataPoint[];
    duringData?: StressDataPoint[];
    postData?: StressDataPoint[];
  }>(),
  {
    title: 'Stress Levels',
  }
);

const reduction = computed(() => {
  if (!props.preData?.length || !props.postData?.length) return null;

  const preAvg = props.preData.reduce((sum, d) => sum + d.value, 0) / props.preData.length;
  const postAvg = props.postData.reduce((sum, d) => sum + d.value, 0) / props.postData.length;
  if (preAvg <= 0) return null;

  const value = ((preAvg - postAvg) / preAvg) * 100;
  return Number.isFinite(value) ? value : null;
});

const phases = computed(() => [
  {
    label: 'Pre-session',
    points: props.preData ?? [],
    borderColor: 'rgb(245, 158, 11)',
    backgroundColor: 'rgba(245, 158, 11, 0.1)',
  },
  {
    label: 'During session',
    points: props.duringData ?? [],
    borderColor: 'rgb(59, 130, 246)',
    backgroundColor: 'rgba(59, 130, 246, 0.1)',
  },
  {
    label: 'Post-session',
    points: props.postData ?? [],
    borderColor: 'rgb(16, 185, 129)',
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
  },
]);

const chartData = computed<ChartData<'line'> | null>(() => {
  const populated = phases.value.filter((phase) => phase.points.length);
  if (!populated.length) return null;

  const totalPoints = populated.reduce((sum, phase) => sum + phase.points.length, 0);
  const allLabels: string[] = [];
  const datasets: ChartData<'line'>['datasets'] = [];
  let offset = 0;

  for (const phase of populated) {
    const data = new Array<number | null>(totalPoints).fill(null);
    phase.points.forEach((point, index) => {
      allLabels.push(shortTimeFormat.format(new Date(point.timestamp)));
      data[offset + index] = point.value;
    });
    offset += phase.points.length;
    datasets.push({
      label: phase.label,
      data,
      borderColor: phase.borderColor,
      backgroundColor: phase.backgroundColor,
      fill: true,
      tension: 0.4,
      pointRadius: 3,
      pointHoverRadius: 6,
    });
  }

  return {
    labels: allLabels,
    datasets,
  };
});

const animation = useChartMotion();
const chartOptions = computed<ChartOptions<'line'>>(() => ({
  animation: animation.value,
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    tooltip: {
      ...tooltipStyle,
      callbacks: {
        label: (context) => `Stress: ${context.parsed.y}`,
      },
    },
  },
  scales: {
    x: {
      grid: {
        color: 'rgba(25, 62, 52, 0.15)',
      },
      ticks: {
        color: 'rgb(81, 104, 93)',
      },
    },
    y: {
      min: 0,
      max: 100,
      grid: {
        color: 'rgba(25, 62, 52, 0.15)',
      },
      ticks: {
        color: 'rgb(81, 104, 93)',
        callback: (value) => `${value}`,
      },
    },
  },
}));
</script>
