<template>
  <div class="mx-auto aspect-square w-full max-w-80 rounded-xl bg-surface-inset">
    <canvas
      ref="canvasEl"
      class="h-full w-full"
      role="img"
      :aria-label="`Poincaré plot of ${Math.max(0, rrIntervals.length - 1)} pairs of neighboring intervals`"
    />
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRedrawOnResize } from '@/composables/useRedrawOnResize';
import { chartColors } from '../charts/chartColors';
import { drawGrid, drawLabel, prepareCanvas, roundTicks, strokeLine } from '../charts/canvas';

const props = defineProps<{ rrIntervals: number[] }>();

const canvasEl = ref<HTMLCanvasElement | null>(null);

function draw() {
  const surface = prepareCanvas(canvasEl.value);
  const intervals = props.rrIntervals;
  if (!surface || intervals.length < 2) return;
  const { ctx, width, height } = surface;
  // Both axes share one scale, and the plot stays square so the cloud keeps its true shape.
  const side = Math.min(width - 64, height - 84);
  const plot = { left: 50, top: 36, width: side, height: side };
  const right = plot.left + side;
  const bottom = plot.top + side;

  const low = Math.min(...intervals);
  const high = Math.max(...intervals);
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
  for (let i = 0; i < intervals.length - 1; i++) {
    ctx.beginPath();
    ctx.arc(x(intervals[i]), y(intervals[i + 1]), 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

watch(() => props.rrIntervals, draw, { deep: true });
onMounted(draw);
useRedrawOnResize(draw);
</script>
