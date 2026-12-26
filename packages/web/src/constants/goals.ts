import type { UserGoal } from '@breath-in-flow/shared';

/** What people can use the app for. Practice recommends a routine to match. */
export const goals: Array<{ goal: UserGoal; testId: string; label: string; description: string }> =
  [
    {
      goal: 'RELAX',
      testId: 'goal-relax',
      label: 'Relax and unwind',
      description: 'A short, calming pattern for a quick reset.',
    },
    {
      goal: 'TRAIN_DIAPHRAGM',
      testId: 'goal-diaphragm',
      label: 'Train my diaphragm',
      description: 'A conservative cadence for controlled breathing practice.',
    },
    {
      goal: 'BUILD_CONSISTENCY',
      testId: 'goal-consistency',
      label: 'Build a consistent habit',
      description: 'An even, paced rhythm to practice most days.',
    },
    {
      goal: 'EXPLORE_PULSE_VARIABILITY',
      testId: 'goal-pulse',
      label: 'Explore pulse variability',
      description: 'Head to Pulse Variability for an optional pulse-timing check.',
    },
  ];
