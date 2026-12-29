import { chartColors, chartFontFamily } from './chartColors';

// Drawing shared by the Pulse charts, so they read as one set on the dark surface.

export interface Plot {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Tick {
  /** Pixels along the axis. */
  at: number;
  label: string;
}

export type Point = [x: number, y: number];

const LABEL_FONT = `12px ${chartFontFamily}`;

/** Fits the bitmap to the canvas's size on screen and clears it, ready to draw in CSS pixels. */
export function prepareCanvas(canvas: HTMLCanvasElement | null) {
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return null;
  const { width, height } = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const bitmapWidth = Math.round(width * ratio);
  const bitmapHeight = Math.round(height * ratio);
  // Setting a size allocates a new bitmap even when the number stays the same.
  if (canvas.width !== bitmapWidth) canvas.width = bitmapWidth;
  if (canvas.height !== bitmapHeight) canvas.height = bitmapHeight;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

/** Computes padded [min, max] axis bounds in a single pass without argument spread limits. */
export function valueBounds(
  values: readonly number[],
  minMargin: number,
  padRatio: number
): { min: number; max: number } {
  let low = values[0];
  let high = values[0];
  for (let i = 1; i < values.length; i++) {
    const v = values[i];
    if (v < low) low = v;
    if (v > high) high = v;
  }
  const margin = Math.max(minMargin, (high - low) * padRatio);
  return { min: low - margin, max: high + margin };
}

/** Round values inside a range, in whichever step of 1, 2 or 5 comes closest to `count` of them. */
export function roundTicks(min: number, max: number, count: number, minStep = 0): number[] {
  const magnitude = 10 ** Math.floor(Math.log10((max - min) / count));
  const [closest] = [1, 2, 5, 10]
    .map((size) => {
      const step = Math.max(minStep, size * magnitude);
      const first = Math.ceil(min / step);
      return { step, first, length: Math.floor(max / step) - first + 1 };
    })
    .sort((a, b) => Math.abs(a.length - count) - Math.abs(b.length - count));
  return Array.from(closest, (_, index) => (closest.first + index) * closest.step);
}

/** Whole seconds inside a recording, in steps people count in. */
export function secondTicks(start: number, end: number): number[] {
  const step = [5, 10, 15, 30, 60].find((seconds) => (end - start) / seconds <= 5) ?? 120;
  const ticks: number[] = [];
  for (let time = Math.ceil(start / step) * step; time <= end; time += step) ticks.push(time);
  return ticks;
}

export function strokeLine(ctx: CanvasRenderingContext2D, from: Point, to: Point) {
  ctx.beginPath();
  ctx.moveTo(...from);
  ctx.lineTo(...to);
  ctx.stroke();
}

/** Hairlines and labels for the values, and labels along the baseline. */
export function drawGrid(ctx: CanvasRenderingContext2D, plot: Plot, values: Tick[], base: Tick[]) {
  const right = plot.left + plot.width;
  const bottom = plot.top + plot.height;
  // Half a pixel keeps a one-pixel line sharp instead of smearing it over two.
  const crisp = (at: number) => Math.round(at) + 0.5;

  ctx.lineWidth = 1;
  ctx.font = LABEL_FONT;
  ctx.fillStyle = chartColors.muted;
  ctx.strokeStyle = chartColors.lineSubtle;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const { at, label } of values) {
    strokeLine(ctx, [plot.left, crisp(at)], [right, crisp(at)]);
    ctx.fillText(label, plot.left - 8, at);
  }

  ctx.strokeStyle = chartColors.lineStrong;
  strokeLine(ctx, [plot.left, crisp(bottom)], [right, crisp(bottom)]);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const { at, label } of base) ctx.fillText(label, at, bottom + 8);
}

/** Keeps marks inside the plot while `draw` runs. */
export function clipTo(ctx: CanvasRenderingContext2D, plot: Plot, draw: () => void) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.left, plot.top, plot.width, plot.height);
  ctx.clip();
  draw();
  ctx.restore();
}

function tracePath(ctx: CanvasRenderingContext2D, points: Point[]) {
  ctx.beginPath();
  points.forEach((point, index) => (index === 0 ? ctx.moveTo(...point) : ctx.lineTo(...point)));
}

export function drawLine(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  color: string = chartColors.sage
) {
  tracePath(ctx, points);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.stroke();
}

/** A light wash from the line down to the baseline. */
export function drawWash(ctx: CanvasRenderingContext2D, points: Point[], bottom: number) {
  if (points.length < 2) return;
  tracePath(ctx, points);
  ctx.lineTo(points[points.length - 1][0], bottom);
  ctx.lineTo(points[0][0], bottom);
  ctx.closePath();
  ctx.fillStyle = `${chartColors.sage}1a`;
  ctx.fill();
}

/** A dot with a ring of the surface color, so it stays separate from the line under it. */
export function drawDot(
  ctx: CanvasRenderingContext2D,
  [x, y]: Point,
  color: string = chartColors.sage,
  radius = 4
) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = chartColors.inset;
  ctx.lineWidth = 2;
  ctx.stroke();
}

export function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  [x, y]: Point,
  { align = 'center', strong = false }: { align?: CanvasTextAlign; strong?: boolean } = {}
) {
  ctx.font = strong ? `600 ${LABEL_FONT}` : LABEL_FONT;
  ctx.fillStyle = strong ? chartColors.primary : chartColors.muted;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}
