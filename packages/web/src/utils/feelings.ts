import type { FeelingScore } from '@breath-in-flow/shared';

/** The comfort ratings of a check-in, from least to most comfortable. */
export const feelings: Record<FeelingScore, { icon: string; label: string }> = {
  1: { icon: 'worried', label: 'Very uncomfortable' },
  2: { icon: 'frown', label: 'Uncomfortable' },
  3: { icon: 'meh', label: 'Neutral' },
  4: { icon: 'smile', label: 'Comfortable' },
  5: { icon: 'laugh', label: 'Very comfortable' },
};
