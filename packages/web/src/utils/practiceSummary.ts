import {
  BreathingConfigSchema,
  calculateSetTime,
  calculateTotalCycleTime,
  formatTime,
  type BreathingPhase,
  type BreathingConfig,
  type SessionSet,
} from '@breath-in-flow/shared';

export interface PracticeSummary {
  duration: string;
  detail: string;
}

export function formatSeconds(totalSeconds: number): string {
  const roundedTotal = Number(totalSeconds.toFixed(2));
  const minutes = Math.floor(roundedTotal / 60);
  const seconds = Number((roundedTotal - minutes * 60).toFixed(2));
  const secondsText = `${seconds}s`;

  if (minutes === 0) return secondsText;
  if (seconds === 0) return `${minutes}m`;
  return `${minutes}m ${secondsText}`;
}

export function getPracticeSummary(config: BreathingConfig): PracticeSummary | null {
  const result = BreathingConfigSchema.safeParse(config);
  if (!result.success) return null;

  const parsed = result.data;
  const setSeconds = calculateSetTime(parsed);
  const hasUserControlledHold =
    parsed.extendedHoldEnabled &&
    (parsed.extendedHoldMode === 'TOLERANCE' ||
      (parsed.secondExtendedHoldEnabled && parsed.secondExtendedHoldMode === 'TOLERANCE'));

  const openEnded = parsed.targetSets === 0;
  const scheduledSeconds = openEnded
    ? setSeconds
    : setSeconds * parsed.targetSets +
      parsed.restBetweenSetsSeconds * Math.max(0, parsed.targetSets - 1);
  const duration = `${formatSeconds(scheduledSeconds)}${hasUserControlledHold ? '+' : ''}${
    openEnded ? ' / set' : ''
  }`;

  const detailParts = [
    `${parsed.repetitions} ${parsed.repetitions === 1 ? 'rep' : 'reps'}`,
    openEnded ? 'Open-ended' : `${parsed.targetSets} ${parsed.targetSets === 1 ? 'set' : 'sets'}`,
  ];
  if ((openEnded || parsed.targetSets > 1) && parsed.restBetweenSetsSeconds === 0) {
    detailParts.push('rests at your pace');
  }
  if (hasUserControlledHold) detailParts.push('holds at your pace');

  return { duration, detail: detailParts.join(' · ') };
}

// Fast breathing and long holds are the patterns that can make someone faint.
const FAST_BREATH_SECONDS = 4;
const LONG_HOLD_SECONDS = 15;

export function practiceCaution(config: BreathingConfig): string | null {
  const { inhaleTime, inhaleHoldTime, exhaleTime, exhaleHoldTime } = config;
  const intense =
    config.extendedHoldEnabled ||
    Math.max(inhaleHoldTime, exhaleHoldTime) >= LONG_HOLD_SECONDS ||
    inhaleTime + inhaleHoldTime + exhaleTime + exhaleHoldTime <= FAST_BREATH_SECONDS;
  return intense
    ? 'Sit or lie down. Never practice this in water or while driving, and stop if you feel light-headed.'
    : null;
}

export function formatSessionPattern({
  inhaleTime,
  inhaleHoldTime = 0,
  exhaleTime,
  exhaleHoldTime = 0,
}: BreathingConfig): string {
  const phases = [inhaleTime];
  if (inhaleHoldTime > 0 || exhaleHoldTime > 0) phases.push(inhaleHoldTime);
  phases.push(exhaleTime);
  if (exhaleHoldTime > 0) phases.push(exhaleHoldTime);
  return phases.map((seconds) => `${seconds}s`).join(' · ');
}

// What a practice added up to. The time covers breathing and holds, not rests or pauses.
export function sessionTotals(sets: SessionSet[], config: BreathingConfig) {
  const breaths = sets.reduce((sum, set) => sum + set.completedRepetitions, 0);
  const holds = sets.flatMap((set) => set.extendedHolds.map((hold) => hold.actualDuration));
  const seconds = holds.reduce(
    (sum, hold) => sum + hold,
    breaths * calculateTotalCycleTime(config)
  );
  const totals = [
    { label: 'Time', value: formatSeconds(Math.round(seconds)) },
    { label: breaths === 1 ? 'Breath' : 'Breaths', value: String(breaths) },
  ];
  if (config.targetSets !== 1) {
    totals.push({ label: sets.length === 1 ? 'Set' : 'Sets', value: String(sets.length) });
  }
  if (holds.length) {
    totals.push({
      label: holds.length === 1 ? 'Breath hold' : 'Longest hold',
      value: formatSeconds(Math.round(Math.max(...holds))),
    });
  }
  return totals;
}

export function formatSessionDate(date: Date): string {
  return new Date(date).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

// Only offer lengths achievable with whole repetitions. Don't silently change a
// prescribed multi-set routine, an extended hold, or an open-ended session.
export function practiceLengths(config: BreathingConfig) {
  if (config.extendedHoldEnabled || config.targetSets !== 1) return [];
  const cycle =
    config.inhaleTime + config.inhaleHoldTime + config.exhaleTime + config.exhaleHoldTime;
  const choices = new Set([config.repetitions]);
  for (const minutes of [1, 3, 5, 10]) {
    const count = Math.round((60 * minutes) / cycle);
    if (count >= 1 && count <= 100) choices.add(count);
    if (choices.size === 4) break;
  }
  return [...choices]
    .sort((a, b) => a - b)
    .map((count) => ({
      count,
      label: formatSeconds(count * cycle),
    }));
}

// The timeline is determinate only when there are no user-paced holds or breaks.
export function remainingPracticeTime(
  config: BreathingConfig,
  phase: BreathingPhase,
  repetition: number,
  currentTime: number
): string | null {
  if (config.targetSets !== 1 || config.extendedHoldEnabled) return null;
  const { inhaleTime, inhaleHoldTime, exhaleTime, exhaleHoldTime } = config;
  const after: Partial<Record<BreathingPhase, number>> = {
    INHALE: inhaleHoldTime + exhaleTime + exhaleHoldTime,
    INHALE_HOLD: exhaleTime + exhaleHoldTime,
    EXHALE: exhaleHoldTime,
    EXHALE_HOLD: 0,
  };
  const remainder = after[phase];
  if (remainder === undefined) return null;
  const cycle = inhaleTime + inhaleHoldTime + exhaleTime + exhaleHoldTime;
  const seconds = Math.ceil((config.repetitions - repetition) * cycle + remainder + currentTime);
  return seconds < 60 ? seconds + 's' : formatTime(seconds);
}
