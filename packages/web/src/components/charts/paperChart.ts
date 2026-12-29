import {
  BarElement,
  CategoryScale,
  Chart,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';
import { computed } from 'vue';
import { useReducedMotion } from '@/composables/useReducedMotion';
import { chartFontFamily, paperChartColors as colors } from './chartColors';

Chart.register(CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip);

// Options shared by both Analytics charts, so they read as one set.
export function useChartMotion() {
  const reduced = useReducedMotion();
  return computed(() => (reduced.value ? (false as const) : { duration: 450 }));
}

export const axisTicks = {
  color: colors.muted,
  font: { family: chartFontFamily, size: 12 },
  maxRotation: 0,
  autoSkip: false,
};

export const valueAxis = {
  min: 0,
  border: { display: false },
  grid: { color: colors.lineSubtle, drawTicks: false },
};

export const tooltipStyle = {
  backgroundColor: colors.primary,
  titleColor: colors.card,
  bodyColor: colors.card,
  titleFont: { family: chartFontFamily, size: 15, weight: 600 },
  bodyFont: { family: chartFontFamily, size: 12 },
  padding: 10,
  cornerRadius: 10,
  caretSize: 5,
};

export function drawValue(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  align: CanvasTextAlign
) {
  ctx.save();
  ctx.font = `600 12px ${chartFontFamily}`;
  ctx.fillStyle = colors.primary;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
  ctx.restore();
}
