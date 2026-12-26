import type { UserGoal } from '@breath-in-flow/shared';
import { guidedPresets, type GuidedPreset } from '@/data/guidedPresets';

const GOAL_PRESETS: Partial<Record<UserGoal, string>> = {
  RELAX: 'stress-relief-quick',
  TRAIN_DIAPHRAGM: 'diaphragm-resistance-starter',
  BUILD_CONSISTENCY: 'coherent-breathing',
};

// The built-in routine that suits a goal. Exploring pulse variability has none.
export function recommendedRoutine(goal?: UserGoal): GuidedPreset | undefined {
  const id = goal && GOAL_PRESETS[goal];
  return guidedPresets.find((routine) => routine.id === id);
}
