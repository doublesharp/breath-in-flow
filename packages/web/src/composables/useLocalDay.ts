import { onMounted, onUnmounted, ref, type Ref } from 'vue';
import { formatLocalDate } from '@/utils/localDate';

const sharedLocalDay = ref(new Date());
let currentDayKey = formatLocalDate(sharedLocalDay.value);
let activeConsumers = 0;
let midnightTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleMidnight(now: Date) {
  clearTimeout(midnightTimer);
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  midnightTimer = setTimeout(
    () => refreshLocalDay(true),
    Math.max(1_000, next.getTime() - now.getTime())
  );
}

function syncLocalDay(force = false): Date {
  const now = new Date();
  const nextDayKey = formatLocalDate(now);
  if (force || nextDayKey !== currentDayKey) {
    currentDayKey = nextDayKey;
    sharedLocalDay.value = now;
  }
  return now;
}

function refreshLocalDay(force = false) {
  if (!force && document.hidden) return;
  const now = syncLocalDay(force);
  scheduleMidnight(now);
}

function handleVisibilityOrFocus() {
  refreshLocalDay(false);
}

/**
 * Shared reactive local clock that refreshes on mount, local midnight, and
 * cross-day visibility/focus changes without triggering same-day chart redraws.
 */
export function useLocalDay(): Ref<Date> {
  // Synchronize before the first render so freshly mounted views always see the current day.
  syncLocalDay(activeConsumers === 0);

  onMounted(() => {
    const isFirst = activeConsumers === 0;
    activeConsumers += 1;
    if (isFirst) {
      refreshLocalDay(true);
      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
      window.addEventListener('focus', handleVisibilityOrFocus);
    } else {
      refreshLocalDay(false);
    }
  });

  onUnmounted(() => {
    activeConsumers = Math.max(0, activeConsumers - 1);
    if (activeConsumers === 0) {
      clearTimeout(midnightTimer);
      midnightTimer = undefined;
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    }
  });

  return sharedLocalDay;
}
