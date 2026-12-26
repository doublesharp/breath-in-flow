import { onMounted, onUnmounted } from 'vue';

/**
 * A canvas keeps the bitmap it was drawn with, so a chart looks stretched after a
 * window resize or a phone rotation until it is drawn again.
 *
 * Returns the same redraw for data that changes often: at most one drawing per frame.
 */
export function useRedrawOnResize(draw: () => void) {
  let frame = 0;
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  };

  onMounted(() => window.addEventListener('resize', schedule, { passive: true }));
  onUnmounted(() => {
    window.removeEventListener('resize', schedule);
    cancelAnimationFrame(frame);
  });
  return schedule;
}
