<template>
  <section class="chart-card" :data-testid="`${id}-chart-container`">
    <div class="flex flex-wrap items-baseline justify-between gap-x-4">
      <h3>{{ title }}</h3>
      <p v-if="shown" :data-testid="`${id}-readout`" class="text-sm text-secondary tabular-nums">
        <b class="text-xl font-semibold text-primary">{{ format(shown.value) }}</b> {{ unit }}
      </p>
    </div>
    <p v-if="shown" class="chart-summary flex justify-between gap-4">
      <span :data-testid="`${id}-comparable-count`">
        {{ points.length }} {{ shown.protocol }} {{ points.length === 1 ? 'reading' : 'readings' }}
      </span>
      <span>{{ selected === null ? 'Latest' : readingDate.format(shown.date) }}</span>
    </p>
    <p v-else class="chart-empty">No readings in this range.</p>

    <div v-show="points.length" class="mt-3 h-44 rounded-xl bg-surface-inset">
      <canvas
        ref="canvasEl"
        class="h-full w-full touch-pan-y"
        role="img"
        :aria-label="`${title} over time`"
        :aria-describedby="`${id}-trend-data`"
        :data-testid="`${id}-canvas`"
        @pointerdown="inspect"
        @pointermove="inspect"
        @pointerleave="stopInspecting"
      />
    </div>
    <p v-if="showsAverage" class="mt-3 flex items-center gap-2 text-xs text-muted">
      <svg viewBox="0 0 24 4" class="h-1 w-6 text-clay" aria-hidden="true">
        <path d="M0 2h24" stroke="currentColor" stroke-width="2" stroke-dasharray="6 3" />
      </svg>
      Average of the last {{ AVERAGE_READINGS }} readings
    </p>

    <!-- A table grows past the one-pixel box that hides it, and would widen the page on a narrow phone. -->
    <div class="sr-only">
      <table :id="`${id}-trend-data`">
        <caption>
          {{
            title
          }}
          plotted data
        </caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">{{ title }} ({{ unit }})</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="point in points" :key="point.id">
            <td>
              <time :datetime="point.date.toISOString()">{{ formatLocalDate(point.date) }}</time>
            </td>
            <td>{{ format(point.value) }} {{ unit }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRedrawOnResize } from '../composables/useRedrawOnResize';
import { formatLocalDate } from '../utils/localDate';
import { chartColors } from './charts/chartColors';
import {
  drawDot,
  drawGrid,
  drawLine,
  drawWash,
  prepareCanvas,
  roundTicks,
  strokeLine,
  type Point,
} from './charts/canvas';

const props = withDefaults(
  defineProps<{
    id: string;
    title: string;
    unit: string;
    /** Oldest first. */
    points: { id: string; date: Date; value: number; protocol: string }[];
    decimals?: number;
  }>(),
  { decimals: 0 }
);

const AVERAGE_READINGS = 7;
const DATE_LABEL_WIDTH = 44;
const axisDate = new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' });
const readingDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

const canvasEl = ref<HTMLCanvasElement | null>(null);
const selected = ref<number | null>(null);
const shown = computed(() => props.points[selected.value ?? props.points.length - 1]);
const showsAverage = computed(() => props.points.length >= AVERAGE_READINGS);
const format = (value: number) => value.toFixed(props.decimals);

/** Local midnights to mark, far enough apart to label. Readings from one day mark the first reading instead. */
function dateTicks(from: number, to: number, plotWidth: number): number[] {
  const days = (to - from) / 86_400_000;
  const most = Math.max(1, Math.floor(plotWidth / DATE_LABEL_WIDTH));
  const step = [1, 2, 7, 14, 30, 60, 90].find((option) => days / option <= most) ?? Math.ceil(days / most);
  const ticks: number[] = [];
  const day = new Date(from);
  day.setHours(24, 0, 0, 0);
  while (day.getTime() <= to) {
    ticks.push(day.getTime());
    day.setDate(day.getDate() + step);
  }
  return ticks.length > 0 ? ticks : [from];
}

let plotted: Point[] = [];

function draw() {
  const surface = prepareCanvas(canvasEl.value);
  if (!surface || props.points.length === 0) return;
  const { ctx, width, height } = surface;
  const plot = { left: 44, top: 14, width: width - 62, height: height - 42 };
  const bottom = plot.top + plot.height;

  const values = props.points.map((point) => point.value);
  const margin = Math.max(1, (Math.max(...values) - Math.min(...values)) * 0.1);
  const min = Math.min(...values) - margin;
  const max = Math.max(...values) + margin;
  const from = props.points[0].date.getTime();
  const to = props.points[props.points.length - 1].date.getTime();
  const x = (time: number) => plot.left + (from === to ? 0.5 : (time - from) / (to - from)) * plot.width;
  const y = (value: number) => bottom - ((value - min) / (max - min)) * plot.height;

  drawGrid(
    ctx,
    plot,
    roundTicks(min, max, 4).map((value) => ({ at: y(value), label: format(value) })),
    dateTicks(from, to, plot.width).map((time) => ({ at: x(time), label: axisDate.format(time) }))
  );

  plotted = props.points.map((point): Point => [x(point.date.getTime()), y(point.value)]);
  if (selected.value !== null) {
    ctx.strokeStyle = chartColors.lineStrong;
    ctx.lineWidth = 1;
    strokeLine(ctx, [plotted[selected.value][0], plot.top], [plotted[selected.value][0], bottom]);
  }
  drawWash(ctx, plotted, bottom);
  drawLine(ctx, plotted);
  if (showsAverage.value) {
    ctx.setLineDash([6, 3]);
    drawLine(
      ctx,
      values.map((_, index): Point => {
        const recent = values.slice(Math.max(0, index - AVERAGE_READINGS + 1), index + 1);
        return [plotted[index][0], y(recent.reduce((sum, value) => sum + value, 0) / recent.length)];
      }),
      chartColors.clay
    );
    ctx.setLineDash([]);
  }
  // Dots would merge into a thick line once readings sit closer than their width.
  if (plot.width / plotted.length > 9) for (const point of plotted) drawDot(ctx, point);
  drawDot(ctx, plotted[selected.value ?? plotted.length - 1], chartColors.primary);
}

function inspect(event: PointerEvent) {
  let nearest = 0;
  plotted.forEach(([x], index) => {
    if (Math.abs(x - event.offsetX) < Math.abs(plotted[nearest][0] - event.offsetX)) nearest = index;
  });
  selected.value = nearest;
}

// Lifting a finger also ends in `pointerleave`; the reading stays up so it can be read.
function stopInspecting(event: PointerEvent) {
  if (event.pointerType === 'mouse') selected.value = null;
}

watch(
  () => props.points,
  () => {
    selected.value = null;
  }
);
watch([() => props.points, selected], draw, { flush: 'post' });
onMounted(draw);
useRedrawOnResize(draw);
</script>
