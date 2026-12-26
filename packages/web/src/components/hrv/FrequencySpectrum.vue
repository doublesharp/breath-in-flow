<template>
  <div class="h-48 rounded-xl bg-surface-inset">
    <canvas ref="canvasEl" class="h-full w-full" role="img" :aria-label="summary" />
  </div>
</template>

<script setup lang="ts">
import type { SpectralPoint } from '@breath-in-flow/shared';
import { computed, onMounted, ref, watch } from 'vue';
import { useRedrawOnResize } from '@/composables/useRedrawOnResize';
import { chartColors } from '../charts/chartColors';
import {
  drawDot,
  drawGrid,
  drawLabel,
  drawLine,
  drawWash,
  prepareCanvas,
  strokeLine,
  type Point,
} from '../charts/canvas';

const props = defineProps<{ spectrum: SpectralPoint[]; lfPeak: number; hfPeak: number }>();

const canvasEl = ref<HTMLCanvasElement | null>(null);
const formatHz = (frequency: number) => `${frequency.toFixed(2)} Hz`;
const summary = computed(
  () => `Frequency spectrum. The LF peak is at ${formatHz(props.lfPeak)} and the HF peak at ${formatHz(props.hfPeak)}.`
);

const HIGHEST_FREQUENCY = 0.42;
const bands = [
  { label: 'LF', from: 0.04, to: 0.15 },
  { label: 'HF', from: 0.15, to: 0.4 },
];

function draw() {
  const surface = prepareCanvas(canvasEl.value);
  const shown = props.spectrum.filter((point) => point.frequency <= HIGHEST_FREQUENCY);
  if (!surface || shown.length < 2) return;
  const { ctx, width, height } = surface;
  const plot = { left: 16, top: 52, width: width - 32, height: height - 80 };
  const bottom = plot.top + plot.height;
  const strongest = Math.max(...shown.map((point) => point.power)) || 1;
  const x = (frequency: number) => plot.left + (frequency / HIGHEST_FREQUENCY) * plot.width;
  const y = (power: number) => bottom - (power / strongest) * plot.height;

  // Only the shape matters here, so the height has no scale to read off.
  drawGrid(
    ctx,
    plot,
    [],
    [0.1, 0.2, 0.3, 0.4].map((frequency) => ({
      at: x(frequency),
      label: frequency === 0.4 ? '0.4 Hz' : `${frequency}`,
    }))
  );
  ctx.strokeStyle = chartColors.lineSubtle;
  for (const edge of [0.04, 0.15, 0.4]) strokeLine(ctx, [x(edge), 12], [x(edge), bottom]);
  for (const band of bands) drawLabel(ctx, band.label, [x((band.from + band.to) / 2), 18]);

  const points = shown.map((point): Point => [x(point.frequency), y(point.power)]);
  drawWash(ctx, points, bottom);
  drawLine(ctx, points);

  for (const frequency of [props.lfPeak, props.hfPeak]) {
    const nearest = shown.reduce((best, point) =>
      Math.abs(point.frequency - frequency) < Math.abs(best.frequency - frequency) ? point : best
    );
    const peak: Point = [x(nearest.frequency), y(nearest.power)];
    drawDot(ctx, peak);
    // Nothing rises above a peak, so its label never crosses the line there.
    drawLabel(ctx, formatHz(frequency), [peak[0], peak[1] - 14], { strong: true });
  }
}

watch(() => props, draw, { deep: true });
onMounted(draw);
useRedrawOnResize(draw);
</script>
