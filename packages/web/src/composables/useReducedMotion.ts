import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' && Boolean(window.matchMedia?.(REDUCED_MOTION_QUERY).matches)
  );
}

/** Reactive prefers-reduced-motion flag with safe listener registration and cleanup. */
export function useReducedMotion(onChange?: (matches: boolean) => void): Ref<boolean> {
  const motionQuery =
    typeof window === 'undefined' ? null : (window.matchMedia?.(REDUCED_MOTION_QUERY) ?? null);
  const reduceMotion = ref(motionQuery?.matches ?? false);

  const handleChange = (event: MediaQueryListEvent) => {
    reduceMotion.value = event.matches;
    onChange?.(event.matches);
  };

  onMounted(() => motionQuery?.addEventListener('change', handleChange));
  onBeforeUnmount(() => motionQuery?.removeEventListener('change', handleChange));

  return reduceMotion;
}
