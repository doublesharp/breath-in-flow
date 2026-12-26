import { describe, it, expect } from 'vitest';
import { recommendedRoutine } from '@/services/recommendationService';

describe('recommendedRoutine', () => {
  it.each([
    ['RELAX', 'Stress Relief (Quick)'],
    ['TRAIN_DIAPHRAGM', 'Diaphragm Resistance Training — Starter'],
    ['BUILD_CONSISTENCY', 'Coherent Breathing'],
  ] as const)('suggests a built-in routine for %s', (goal, name) => {
    expect(recommendedRoutine(goal)?.config.name).toBe(name);
  });

  it.each(['EXPLORE_PULSE_VARIABILITY', undefined] as const)('has no routine for %s', (goal) => {
    expect(recommendedRoutine(goal)).toBeUndefined();
  });
});
