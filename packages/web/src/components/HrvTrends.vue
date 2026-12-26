<template>
  <div
    v-if="measurements.length === 0"
    class="rounded-xl border border-sand/25 bg-surface-card p-5"
    data-testid="trends-empty"
  >
    <h3 class="font-semibold text-primary">Your pulse trends start here</h3>
    <p class="mt-1 text-sm text-muted">
      Take a 2-minute Quick Check to record your first reading. Repeat it under similar conditions to see how your pulse
      variability changes over time.
    </p>
    <slot name="empty-action" />
  </div>
  <div v-else class="hrv-trends">
    <!-- Time range selector -->
    <div class="flex flex-wrap gap-2 mb-4" data-testid="time-range-selector">
      <button
        v-for="range in timeRanges"
        :key="range.days"
        :data-testid="`range-btn-${range.label}`"
        :class="[
          'px-3 py-1.5 rounded-lg text-sm font-medium transition-colors',
          selectedDays === range.days
            ? 'bg-sage text-surface-page'
            : 'bg-surface-raised text-secondary hover:bg-surface-card',
        ]"
        :aria-pressed="selectedDays === range.days"
        @click="selectedDays = range.days"
      >
        {{ range.label }}
      </button>
    </div>

    <div class="mb-4 space-y-1.5">
      <p class="text-xs text-muted" data-testid="comparison-guidance">
        Compare readings collected with the same protocol, duration, sensor, and conditions.
      </p>
      <p v-if="hasSeparatedAlgorithmVersions" class="text-xs text-muted" data-testid="algorithm-version-notice">
        Pulse variability (RMSSD) and frequency trends only compare readings from the same pulse-timing version, so
        earlier readings are kept separate rather than showing a false change. Average pulse rate continues across
        versions.
      </p>
    </div>

    <!-- Charts -->
    <div class="space-y-4">
      <!-- RMSSD Trend -->
      <div class="rounded-xl border border-line-subtle bg-surface-card p-4" data-testid="rmssd-chart-container">
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2">
          <h3 class="text-sm font-semibold text-secondary uppercase tracking-wider">RMSSD Trend</h3>
          <span class="text-xs text-muted">{{ rmssdMeasurements.length }} comparable readings</span>
        </div>
        <div class="relative h-40 rounded-lg bg-surface-inset">
          <canvas
            ref="rmssdCanvas"
            class="w-full h-full"
            data-testid="rmssd-canvas"
            aria-describedby="rmssd-trend-data"
          />
          <div
            v-if="rmssdMeasurements.length === 0"
            class="absolute inset-0 flex items-center justify-center px-3 text-center text-muted text-sm"
          >
            No data in selected range
          </div>
        </div>
        <table id="rmssd-trend-data" class="sr-only">
          <caption>
            RMSSD trend plotted data
          </caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">RMSSD (ms)</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="point in rmssdTrendData" :key="point.id">
              <td>
                <time :datetime="point.date.toISOString()">{{ formatLocalDate(point.date) }}</time>
              </td>
              <td>{{ formatRoundedMetric(point.value, 'ms') }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Normalized LF Power Trend -->
      <div class="rounded-xl border border-line-subtle bg-surface-card p-4" data-testid="lf-power-chart-container">
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2">
          <h3 class="text-sm font-semibold text-secondary uppercase tracking-wider">Normalized LF Trend</h3>
          <span class="text-xs text-muted" data-testid="lf-comparable-count">
            {{ lfPowerMeasurements.length }} comparable readings
          </span>
        </div>
        <div class="relative h-40 rounded-lg bg-surface-inset">
          <canvas
            ref="lfPowerCanvas"
            class="w-full h-full"
            data-testid="lf-power-canvas"
            aria-describedby="lf-power-trend-data"
          />
          <div
            v-if="lfPowerMeasurements.length === 0"
            class="absolute inset-0 flex items-center justify-center px-3 text-center text-muted text-sm"
          >
            No data in selected range
          </div>
        </div>
        <table id="lf-power-trend-data" class="sr-only">
          <caption>
            Normalized LF power trend plotted data
          </caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Normalized LF power (%)</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="point in lfPowerTrendData" :key="point.id">
              <td>
                <time :datetime="point.date.toISOString()">{{ formatLocalDate(point.date) }}</time>
              </td>
              <td>{{ formatLfPower(point.value) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Average pulse rate trend -->
      <div class="rounded-xl border border-line-subtle bg-surface-card p-4" data-testid="hr-chart-container">
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2">
          <h3 class="text-sm font-semibold text-secondary uppercase tracking-wider">Average Pulse Rate</h3>
          <span class="text-xs text-muted">{{ pulseMeasurements.length }} comparable readings</span>
        </div>
        <div class="relative h-40 rounded-lg bg-surface-inset">
          <canvas ref="hrCanvas" class="w-full h-full" data-testid="hr-canvas" aria-describedby="hr-trend-data" />
          <div
            v-if="pulseMeasurements.length === 0"
            class="absolute inset-0 flex items-center justify-center px-3 text-center text-muted text-sm"
          >
            No data in selected range
          </div>
        </div>
        <table id="hr-trend-data" class="sr-only">
          <caption>
            Average pulse rate trend plotted data
          </caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Average pulse rate (BPM)</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="point in heartRateTrendData" :key="point.id">
              <td>
                <time :datetime="point.date.toISOString()">{{ formatLocalDate(point.date) }}</time>
              </td>
              <td>{{ formatRoundedMetric(point.value, 'BPM') }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Morning Readiness Score -->
      <div
        v-if="morningReadinessData.length > 0"
        class="rounded-xl border border-line-subtle bg-surface-card p-4"
        data-testid="readiness-chart-container"
      >
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2">
          <h3 class="text-sm font-semibold text-secondary uppercase tracking-wider">Morning Protocol RMSSD</h3>
          <span class="text-xs text-muted" data-testid="morning-comparable-count">
            {{ morningMeasurements.length }} comparable readings
          </span>
        </div>
        <div class="relative h-40 rounded-lg bg-surface-inset">
          <canvas
            ref="readinessCanvas"
            class="w-full h-full"
            data-testid="readiness-canvas"
            aria-describedby="readiness-trend-data"
          />
        </div>
        <table id="readiness-trend-data" class="sr-only">
          <caption>
            Morning protocol RMSSD trend plotted data
          </caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Morning protocol RMSSD (ms)</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="point in morningReadinessData" :key="point.id">
              <td>
                <time :datetime="point.date.toISOString()">{{ formatLocalDate(point.date) }}</time>
              </td>
              <td>{{ formatRoundedMetric(point.value, 'ms') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { chartColors } from './charts/chartColors';
import { ref, computed, watch, onMounted, nextTick } from 'vue';
import type { HrvMeasurement } from '../composables/useHrvStorage';
import { useRedrawOnResize } from '../composables/useRedrawOnResize';
import { formatLocalDate } from '../utils/localDate';
import { getLatestComparableMeasurements, hasDifferentAlgorithmVersionMeasurements } from '../utils/measurementTrends';

// ─── Props ────────────────────────────────────────────────────────────────────

const props = withDefaults(
  defineProps<{
    measurements: HrvMeasurement[];
    days?: number;
  }>(),
  {
    days: 30,
  }
);

// ─── Time range selector ──────────────────────────────────────────────────────

const timeRanges = [
  { label: '7d', days: 7 },
  { label: '30d', days: 30 },
  { label: '90d', days: 90 },
  { label: 'All', days: 0 },
];

const selectedDays = ref(props.days);

// ─── Canvas refs ──────────────────────────────────────────────────────────────

const rmssdCanvas = ref<HTMLCanvasElement | null>(null);
const lfPowerCanvas = ref<HTMLCanvasElement | null>(null);
const hrCanvas = ref<HTMLCanvasElement | null>(null);
const readinessCanvas = ref<HTMLCanvasElement | null>(null);

// ─── Filtered data ────────────────────────────────────────────────────────────

function filterSelectedRange(measurements: HrvMeasurement[]): HrvMeasurement[] {
  if (selectedDays.value === 0) return measurements;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - selectedDays.value);
  return measurements.filter((measurement) => measurement.completedAt >= cutoff);
}

const rangeMeasurements = computed(() => filterSelectedRange(props.measurements));

const rmssdMeasurements = computed(() =>
  filterSelectedRange(getLatestComparableMeasurements(props.measurements, 'rmssd'))
);
const lfPowerMeasurements = computed(() =>
  filterSelectedRange(getLatestComparableMeasurements(props.measurements, 'frequency-domain'))
);
const pulseMeasurements = computed(() =>
  filterSelectedRange(getLatestComparableMeasurements(props.measurements, 'average-pulse'))
);
const morningMeasurements = computed(() =>
  filterSelectedRange(getLatestComparableMeasurements(props.measurements, 'rmssd', 'morning-readiness'))
);
const hasSeparatedAlgorithmVersions = computed(
  () =>
    hasDifferentAlgorithmVersionMeasurements(rangeMeasurements.value, 'rmssd') ||
    hasDifferentAlgorithmVersionMeasurements(rangeMeasurements.value, 'frequency-domain') ||
    hasDifferentAlgorithmVersionMeasurements(rangeMeasurements.value, 'rmssd', 'morning-readiness')
);

// ─── Plotted trend data ──────────────────────────────────────────────────────

interface TrendDataPoint {
  id: string;
  date: Date;
  value: number;
}

const rmssdTrendData = computed<TrendDataPoint[]>(() =>
  rmssdMeasurements.value.map((measurement) => ({
    id: measurement.id,
    date: new Date(measurement.completedAt),
    value: measurement.analysis.timeDomain.rmssd,
  }))
);

const lfPowerTrendData = computed<TrendDataPoint[]>(() =>
  lfPowerMeasurements.value.flatMap((measurement) =>
    measurement.analysis.frequencyDomain.available
      ? [
          {
            id: measurement.id,
            date: new Date(measurement.completedAt),
            value: measurement.analysis.frequencyDomain.value.lfPowerNorm,
          },
        ]
      : []
  )
);

const heartRateTrendData = computed<TrendDataPoint[]>(() =>
  pulseMeasurements.value.map((measurement) => ({
    id: measurement.id,
    date: new Date(measurement.completedAt),
    value: measurement.analysis.timeDomain.meanHR,
  }))
);

const morningReadinessData = computed<TrendDataPoint[]>(() => {
  return morningMeasurements.value.map((m) => ({
    id: m.id,
    date: new Date(m.completedAt),
    value: m.analysis.timeDomain.rmssd,
  }));
});

function formatRoundedMetric(value: number, unit: 'ms' | 'BPM'): string {
  return `${Math.round(value)} ${unit}`;
}

function formatLfPower(value: number): string {
  return `${value.toFixed(1)}%`;
}

// ─── Chart utility ───────────────────────────────────────────────────────────

interface TrendChartOptions {
  data: { date: Date; value: number }[];
  width: number;
  height: number;
  lineColor: string;
  fillColor: string;
  showMovingAvg?: boolean;
  movingAvgWindow?: number;
  zones?: { min: number; max: number; color: string }[];
  yLabel?: string;
  formatValue?: (v: number) => string;
}

function computeMovingAverage(data: { date: Date; value: number }[], window: number): (number | null)[] {
  return data.map((_, i) => {
    const start = Math.max(0, i - window + 1);
    const slice = data.slice(start, i + 1);
    return slice.reduce((sum, p) => sum + p.value, 0) / slice.length;
  });
}

const DATE_LABEL_WIDTH = 40;
const axisDate = new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' });

/** Local midnights to mark, far enough apart to label. Readings from one day mark the first reading instead. */
function dateTicks(xMin: number, xMax: number, plotWidth: number): number[] {
  const days = (xMax - xMin) / 86_400_000;
  const maxTicks = Math.max(1, Math.floor(plotWidth / DATE_LABEL_WIDTH));
  const step = [1, 2, 7, 14, 30, 60, 90].find((option) => days / option <= maxTicks) ?? Math.ceil(days / maxTicks);
  const ticks: number[] = [];
  const day = new Date(xMin);
  day.setHours(24, 0, 0, 0);
  while (day.getTime() <= xMax) {
    ticks.push(day.getTime());
    day.setDate(day.getDate() + step);
  }
  return ticks.length > 0 ? ticks : [xMin];
}

function drawTrendChart(ctx: CanvasRenderingContext2D, options: TrendChartOptions): void {
  const { data, width, height, lineColor, fillColor, zones, yLabel, formatValue } = options;
  const showMovingAvg = options.showMovingAvg ?? false;
  const movingAvgWindow = options.movingAvgWindow ?? 7;

  const padL = 48;
  const padR = 16;
  const padT = 12;
  const padB = 32;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  ctx.clearRect(0, 0, width, height);
  if (data.length === 0) return;

  // Y range
  const values = data.map((d) => d.value);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const pad = Math.max(1, (rawMax - rawMin) * 0.1);
  const yMin = rawMin - pad;
  const yMax = rawMax + pad;

  // X range
  const xMin = data[0].date.getTime();
  const xMax = data[data.length - 1].date.getTime() || xMin + 1;

  function toX(t: number): number {
    if (xMax === xMin) return padL + plotW / 2;
    return padL + ((t - xMin) / (xMax - xMin)) * plotW;
  }
  function toY(v: number): number {
    if (yMax === yMin) return padT + plotH / 2;
    return padT + (1 - (v - yMin) / (yMax - yMin)) * plotH;
  }

  // Zones (background bands)
  if (zones && zones.length > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    for (const zone of zones) {
      const clampedMin = Math.max(zone.min, yMin);
      const clampedMax = Math.min(zone.max, yMax);
      if (clampedMax <= clampedMin) continue;
      const y1 = toY(clampedMax);
      const y2 = toY(clampedMin);
      ctx.fillStyle = zone.color;
      ctx.fillRect(padL, y1, plotW, y2 - y1);
    }
    ctx.restore();
  }

  // Grid lines (horizontal)
  ctx.strokeStyle = chartColors.lineSubtle;
  ctx.lineWidth = 1;
  const yStep = computeNiceStep(yMax - yMin, 4);
  for (let v = Math.ceil(yMin / yStep) * yStep; v <= yMax; v += yStep) {
    const y = toY(v);
    if (y < padT || y > padT + plotH) continue;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
  }

  // Grid lines (vertical)
  const ticks = dateTicks(xMin, xMax, plotW);
  for (const t of ticks) {
    const x = toX(t);
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
  }

  // Clip for lines
  ctx.save();
  ctx.beginPath();
  ctx.rect(padL, padT, plotW, plotH);
  ctx.clip();

  // Gradient fill under data line
  if (data.length > 1) {
    const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    grad.addColorStop(0, fillColor);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.beginPath();
    ctx.moveTo(toX(data[0].date.getTime()), toY(data[0].value));
    for (let i = 1; i < data.length; i++) {
      ctx.lineTo(toX(data[i].date.getTime()), toY(data[i].value));
    }
    ctx.lineTo(toX(data[data.length - 1].date.getTime()), padT + plotH);
    ctx.lineTo(toX(data[0].date.getTime()), padT + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
  }

  // Data line
  if (data.length > 0) {
    ctx.beginPath();
    ctx.moveTo(toX(data[0].date.getTime()), toY(data[0].value));
    for (let i = 1; i < data.length; i++) {
      ctx.lineTo(toX(data[i].date.getTime()), toY(data[i].value));
    }
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Data points
    for (const point of data) {
      ctx.beginPath();
      ctx.arc(toX(point.date.getTime()), toY(point.value), 3, 0, Math.PI * 2);
      ctx.fillStyle = lineColor;
      ctx.fill();
    }
  }

  // Moving average line
  if (showMovingAvg && data.length >= movingAvgWindow) {
    const mavg = computeMovingAverage(data, movingAvgWindow);
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < data.length; i++) {
      const avg = mavg[i];
      if (avg === null) continue;
      const x = toX(data[i].date.getTime());
      const y = toY(avg);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.strokeStyle = chartColors.sand;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();

  // Axes
  ctx.strokeStyle = chartColors.lineStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, padT);
  ctx.lineTo(padL, padT + plotH);
  ctx.lineTo(padL + plotW, padT + plotH);
  ctx.stroke();

  // Y-axis labels
  ctx.fillStyle = chartColors.muted;
  ctx.font = '10px sans-serif';
  ctx.textAlign = 'right';
  for (let v = Math.ceil(yMin / yStep) * yStep; v <= yMax; v += yStep) {
    const y = toY(v);
    if (y < padT || y > padT + plotH) continue;
    const label = formatValue ? formatValue(v) : String(Math.round(v));
    ctx.fillText(label, padL - 4, y + 3);
  }

  // X-axis date labels
  ctx.textAlign = 'center';
  for (const t of ticks) {
    ctx.fillText(axisDate.format(t), toX(t), padT + plotH + 20);
  }

  // Y-axis label
  if (yLabel) {
    ctx.save();
    ctx.translate(12, padT + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.font = '10px sans-serif';
    ctx.fillStyle = chartColors.muted;
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();
  }
}

function computeNiceStep(range: number, targetTicks: number): number {
  const rough = range / targetTicks;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
  const steps = [1, 2, 5, 10];
  for (const s of steps) {
    if (rough <= s * magnitude) return s * magnitude;
  }
  return magnitude * 10;
}

// ─── Rendering ────────────────────────────────────────────────────────────────

function getCanvasSize(canvas: HTMLCanvasElement): { width: number; height: number } {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const width = rect.width || canvas.offsetWidth || 300;
  const height = rect.height || canvas.offsetHeight || 160;

  if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
    canvas.width = width * dpr;
    canvas.height = height * dpr;
  }
  return { width, height };
}

function drawAllCharts() {
  // RMSSD chart
  if (rmssdCanvas.value) {
    const ctx = rmssdCanvas.value.getContext('2d');
    if (ctx) {
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = getCanvasSize(rmssdCanvas.value);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      drawTrendChart(ctx, {
        data: rmssdTrendData.value,
        width,
        height,
        lineColor: chartColors.sage,
        fillColor: `${chartColors.sage}26`,
        showMovingAvg: true,
        movingAvgWindow: 7,
        yLabel: 'ms',
        formatValue: (v) => `${Math.round(v)}`,
      });
    }
  }

  // Normalized LF power chart
  if (lfPowerCanvas.value) {
    const ctx = lfPowerCanvas.value.getContext('2d');
    if (ctx) {
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = getCanvasSize(lfPowerCanvas.value);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      drawTrendChart(ctx, {
        data: lfPowerTrendData.value,
        width,
        height,
        lineColor: chartColors.sand,
        fillColor: `${chartColors.sand}26`,
        showMovingAvg: true,
        movingAvgWindow: 7,
        yLabel: '%',
        formatValue: (v) => v.toFixed(1),
      });
    }
  }

  // Heart Rate chart
  if (hrCanvas.value) {
    const ctx = hrCanvas.value.getContext('2d');
    if (ctx) {
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = getCanvasSize(hrCanvas.value);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      drawTrendChart(ctx, {
        data: heartRateTrendData.value,
        width,
        height,
        lineColor: chartColors.clay,
        fillColor: `${chartColors.clay}26`,
        showMovingAvg: true,
        movingAvgWindow: 7,
        yLabel: 'BPM',
        formatValue: (v) => String(Math.round(v)),
      });
    }
  }

  // Morning Readiness chart
  if (readinessCanvas.value && morningReadinessData.value.length > 0) {
    const ctx = readinessCanvas.value.getContext('2d');
    if (ctx) {
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = getCanvasSize(readinessCanvas.value);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      drawTrendChart(ctx, {
        data: morningReadinessData.value,
        width,
        height,
        lineColor: chartColors.terracotta,
        fillColor: `${chartColors.terracotta}26`,
        yLabel: 'ms',
        formatValue: (v) => String(Math.round(v)),
      });
    }
  }
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────

onMounted(async () => {
  await nextTick();
  drawAllCharts();
});

useRedrawOnResize(drawAllCharts);

watch(
  [rmssdTrendData, lfPowerTrendData, heartRateTrendData, morningReadinessData],
  async () => {
    await nextTick();
    drawAllCharts();
  },
  { deep: true }
);
</script>
