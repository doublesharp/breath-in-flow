<template>
  <figure>
    <figcaption class="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm text-secondary">
      Pulse (BPM)
      <span class="inline-flex items-center gap-2 text-xs text-muted">
        <span class="h-3 w-3 rounded-[3px] bg-sage/25" aria-hidden="true" />
        Breathing in
      </span>
    </figcaption>
    <div class="h-40 rounded-xl bg-surface-inset">
      <canvas ref="canvasEl" class="h-full w-full" role="img" aria-label="Pulse against the breathing guide" />
    </div>
  </figure>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRedrawOnResize } from '@/composables/useRedrawOnResize';
import { chartColors } from '../charts/chartColors';
import { clipTo, drawGrid, drawLine, prepareCanvas, roundTicks, secondTicks, type Point } from '../charts/canvas';

const props = defineProps<{
  /** Seconds since the breathing guide started its first inhale. */
  hrData: { time: number; hr: number }[];
  inhaleSeconds: number;
  exhaleSeconds: number;
}>();

const canvasEl = ref<HTMLCanvasElement | null>(null);

function draw() {
  const surface = prepareCanvas(canvasEl.value);
  if (!surface || props.hrData.length < 2) return;
  const { ctx, width, height } = surface;
  const plot = { left: 40, top: 12, width: width - 54, height: height - 40 };
  const bottom = plot.top + plot.height;

  const start = props.hrData[0].time;
  const end = props.hrData[props.hrData.length - 1].time;
  const pulses = props.hrData.map((point) => point.hr);
  const low = Math.min(...pulses);
  const high = Math.max(...pulses);
  const margin = Math.max(3, (high - low) * 0.15);
  const min = low - margin;
  const max = high + margin;
  const x = (time: number) => plot.left + ((time - start) / (end - start)) * plot.width;
  const y = (hr: number) => bottom - ((hr - min) / (max - min)) * plot.height;

  clipTo(ctx, plot, () => {
    ctx.fillStyle = `${chartColors.sage}24`;
    const breath = props.inhaleSeconds + props.exhaleSeconds;
    for (let inhale = Math.floor(start / breath) * breath; inhale < end; inhale += breath) {
      ctx.fillRect(x(inhale), plot.top, x(inhale + props.inhaleSeconds) - x(inhale), plot.height);
    }
  });
  drawGrid(
    ctx,
    plot,
    roundTicks(min, max, 3).map((value) => ({ at: y(value), label: String(value) })),
    secondTicks(start, end).map((time) => ({ at: x(time), label: `${time}s` }))
  );
  drawLine(
    ctx,
    props.hrData.map((point): Point => [x(point.time), y(point.hr)])
  );
}

watch(() => props, draw, { deep: true });
onMounted(draw);
useRedrawOnResize(draw);
</script>
