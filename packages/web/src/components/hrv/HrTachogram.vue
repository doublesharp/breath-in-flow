<template>
  <figure>
    <figcaption class="mb-2 flex items-baseline justify-between text-sm text-secondary">
      Pulse
      <span v-if="latest" data-testid="current-pulse" class="tabular-nums">
        <b class="text-xl font-semibold text-primary">{{ Math.round(latest.hr) }}</b> BPM
      </span>
    </figcaption>
    <div class="h-36 rounded-xl bg-surface-inset">
      <canvas ref="canvasEl" class="h-full w-full" role="img" aria-label="Pulse during this measurement" />
    </div>
    <p v-if="hasWeakVisible" class="mt-1.5 text-xs text-muted">Dotted where the signal was weak.</p>
  </figure>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRedrawOnResize } from '@/composables/useRedrawOnResize';
import { chartColors } from '../charts/chartColors';
import {
  clipTo,
  drawDot,
  drawGrid,
  prepareCanvas,
  roundTicks,
  secondTicks,
  strokeLine,
  valueBounds,
  type Point,
} from '../charts/canvas';

interface HrDataPoint {
  time: number;
  hr: number;
  quality: number;
}

const props = withDefaults(defineProps<{ hrData: HrDataPoint[]; duration?: number }>(), { duration: 60 });

const canvasEl = ref<HTMLCanvasElement | null>(null);
const latest = computed(() => props.hrData.at(-1));
const windowStart = computed(() =>
  latest.value ? Math.max(props.hrData[0].time, latest.value.time - props.duration) : 0
);
const visible = computed(() => {
  const points = props.hrData;
  const cutoff = windowStart.value;
  let start = points.length;
  while (start > 0 && points[start - 1].time >= cutoff) start--;
  const inView = points.slice(start);
  // Clip the entering segment before computing the scale and signal warning.
  const first = inView[0];
  if (start > 0 && first.time > cutoff) {
    const before = points[start - 1];
    const fraction = (cutoff - before.time) / (first.time - before.time);
    inView.unshift({
      time: cutoff,
      hr: before.hr + (first.hr - before.hr) * fraction,
      quality: before.quality,
    });
  }
  return inView;
});
const isWeak = (point: HrDataPoint) => point.quality < 0.4;
const hasWeakVisible = computed(() => visible.value.some(isWeak));

function draw() {
  const surface = prepareCanvas(canvasEl.value);
  if (!surface || !latest.value) return;
  const { ctx, width, height } = surface;
  const plot = { left: 40, top: 14, width: width - 54, height: height - 42 };
  const bottom = plot.top + plot.height;

  // Scaled to what is on screen, so an early outlier can't flatten the rest of a recording.
  const { min, max } = valueBounds(
    visible.value.map((point) => point.hr),
    5,
    0.15
  );

  const x = (time: number) => plot.left + ((time - windowStart.value) / props.duration) * plot.width;
  const y = (hr: number) => bottom - ((hr - min) / (max - min)) * plot.height;
  drawGrid(
    ctx,
    plot,
    roundTicks(min, max, 3).map((value) => ({ at: y(value), label: String(value) })),
    secondTicks(windowStart.value, latest.value.time).map((time) => ({ at: x(time), label: `${time}s` }))
  );

  const points = visible.value.map((point): Point => [x(point.time), y(point.hr)]);
  clipTo(ctx, plot, () => {
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (let i = 1; i < points.length; i++) {
      const weak = isWeak(visible.value[i - 1]) || isWeak(visible.value[i]);
      ctx.strokeStyle = weak ? chartColors.muted : chartColors.sage;
      ctx.setLineDash(weak ? [0.5, 5] : []);
      strokeLine(ctx, points[i - 1], points[i]);
    }
  });
  drawDot(ctx, points[points.length - 1], isWeak(latest.value) ? chartColors.muted : undefined);
}

const redraw = useRedrawOnResize(draw);
onMounted(redraw);
watch([visible, () => props.duration], redraw);
</script>
