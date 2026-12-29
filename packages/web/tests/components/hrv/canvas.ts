import { afterEach, beforeEach, expect, vi } from 'vitest';
import { enableAutoUnmount } from '@vue/test-utils';

enableAutoUnmount(afterEach);

const template = document.createElement('canvas').getContext('2d')!;

// Keep the shared happy-dom canvas API, but record each canvas's drawing separately.
beforeEach(() => {
  const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(function (
    this: HTMLCanvasElement
  ) {
    let context = contexts.get(this);
    if (!context) {
      context = Object.fromEntries(
        Object.entries(template).map(([key, value]) => [
          key,
          vi.isMockFunction(value) ? vi.fn(value.getMockImplementation()) : value,
        ])
      ) as CanvasRenderingContext2D;
      contexts.set(this, context);
    }
    return context;
  });
});
afterEach(() => {
  vi.mocked(HTMLCanvasElement.prototype.getBoundingClientRect).mockReset();
  vi.restoreAllMocks();
});

export async function resizeCanvas(canvas: HTMLCanvasElement) {
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 300));
  window.dispatchEvent(new Event('resize'));
  await vi.waitFor(() => expect(canvas.width).toBe(500 * window.devicePixelRatio));
  expect(canvas.height).toBe(300 * window.devicePixelRatio);
}
