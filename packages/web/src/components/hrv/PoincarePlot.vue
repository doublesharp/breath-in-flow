<template>
  <div class="mx-auto aspect-square w-full max-w-80 rounded-xl bg-surface-inset">
    <canvas
      ref="canvasEl"
      class="h-full w-full"
      role="img"
      :aria-label="`Poincaré plot of ${points.length} pairs of neighboring intervals`"
    />
  </div>
</template>

<script setup lang="ts">
import type { PoincarePoint } from '@breath-in-flow/shared';
import { onMounted, ref, watch } from 'vue';
import { useRedrawOnResize } from '@/composables/useRedrawOnResize';
import { chartColors } from '../charts/chartColors';
import { drawGrid, drawLabel, prepareCanvas, roundTicks, strokeLine } from '../charts/canvas';

const props = defineProps<{ points: PoincarePoint[] }>();

const canvasEl = ref<HTMLCanvasElement | null>(null);

function draw() {
  const surface = prepareCanvas(canvasEl.value);
  const { points } = props;
  if (!surface || !points.length) return;
  const { ctx, width, height } = surface;
  // Both axes share one scale, and the plot stays square so the cloud keeps its true shape.
  const side = Math.min(width - 64, height - 84);
  const plot = { left: 50, top: 36, width: side, height: side };
  const right = plot.left + side;
  const bottom = plot.top + side;

  let low = Infinity;
  let high = -Infinity;
  for (const { previousInterval, nextInterval } of points) {
    low = Math.min(low, previousInterval, nextInterval);
    high = Math.max(high, previousInterval, nextInterval);
  }
  const margin = Math.max(20, (high - low) * 0.1);
  const min = low - margin;
  const range = high + margin - min;
  const x = (interval: number) => plot.left + ((interval - min) / range) * side;
  const y = (interval: number) => bottom - ((interval - min) / range) * side;
  const ticks = roundTicks(min, min + range, 3);

  drawGrid(
    ctx,
    plot,
    ticks.map((value) => ({ at: y(value), label: String(value) })),
    ticks.map((value) => ({ at: x(value), label: String(value) }))
  );
  drawLabel(ctx, 'Next interval (ms)', [12, 18], { align: 'left' });
  drawLabel(ctx, 'Interval (ms)', [right, height - 12], { align: 'right' });

  ctx.strokeStyle = chartColors.lineStrong;
  ctx.setLineDash([4, 4]);
  strokeLine(ctx, [plot.left, bottom], [right, plot.top]);
  ctx.setLineDash([]);

  // See-through dots show where the pairs pile up.
  ctx.fillStyle = `${chartColors.sage}99`;
  for (const { previousInterval, nextInterval } of points) {
    ctx.beginPath();
    ctx.arc(x(previousInterval), y(nextInterval), 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

watch(() => props.points, draw, { deep: true });
onMounted(draw);
useRedrawOnResize(draw);
</script>
