import {
  BreathingConfigSchema,
  calculateHoldLeadInTime,
  calculateSetTime,
  calculateTotalCycleTime,
  formatTime,
  type BreathingPhase,
  type BreathingConfig,
  type Session,
  type SessionSet,
  type SessionStatus,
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
    `${parsed.repetitions} ${parsed.repetitions === 1 ? 'breath' : 'breaths'}`,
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
  return [
    `${inhaleTime}s in`,
    ...(inhaleHoldTime > 0 ? [`${inhaleHoldTime}s hold`] : []),
    `${exhaleTime}s out`,
    ...(exhaleHoldTime > 0 ? [`${exhaleHoldTime}s hold`] : []),
  ].join(' · ');
}

// The time covers breathing and holds, with the breath that leads into each hold, but not rests or pauses.
function addUpSets(sets: SessionSet[], config: BreathingConfig) {
  const breaths = sets.reduce((sum, set) => sum + set.completedRepetitions, 0);
  const holds = sets.flatMap((set) => set.extendedHolds.map((hold) => hold.actualDuration));
  const breathing = sets.reduce(
    (sum, { extendedHolds, partialHold }) => {
      const types = extendedHolds.map(({ type }) => type);
      if (partialHold) types.push(partialHold.type);
      return sum + calculateHoldLeadInTime(config, types) + (partialHold?.actualDuration ?? 0);
    },
    breaths * calculateTotalCycleTime(config)
  );
  const seconds = holds.reduce((sum, hold) => sum + hold, breathing);
  return {
    breaths,
    holds: holds.length,
    time: formatSeconds(Math.round(seconds)),
    longestHold: formatSeconds(Math.round(Math.max(0, ...holds))),
  };
}

// What a practice added up to.
export function sessionTotals(sets: SessionSet[], config: BreathingConfig) {
  const { breaths, holds, time, longestHold } = addUpSets(sets, config);
  const totals = [
    { label: 'Time', value: time },
    { label: breaths === 1 ? 'Breath' : 'Breaths', value: String(breaths) },
  ];
  if (config.targetSets !== 1) {
    const completed = sets.filter((set) => set.completedAt).length;
    totals.push({ label: completed === 1 ? 'Set' : 'Sets', value: String(completed) });
  }
  if (holds) {
    totals.push({ label: holds === 1 ? 'Breath hold' : 'Longest hold', value: longestHold });
  }
  const partial = sets.at(-1)?.partialHold;
  if (partial) totals.push({ label: 'Partial hold', value: formatSeconds(partial.actualDuration) });
  return totals;
}

const unfinished: Partial<Record<SessionStatus, string>> = {
  CANCELLED: 'Ended early',
  IN_PROGRESS: 'In progress',
};

// When a session took place, and whether it stopped before its end.
export function sessionMoment({ startedAt, status }: Session): string {
  return [formatSessionDate(startedAt), unfinished[status]].filter(Boolean).join(' · ');
}

// The same with what it added up to, for a list: "Today, 6:12 PM · 3m 28s · 46s hold".
export function sessionLine(session: Session): string {
  const { breaths, holds, time, longestHold } = addUpSets(session.sets, session.configSnapshot);
  const parts = [
    formatSessionDate(session.startedAt),
    breaths || holds ? time : '',
    holds ? `${longestHold} hold` : '',
    unfinished[session.status],
  ];
  return breakBetweenParts(parts.filter(Boolean).join(' · '));
}

// Wraps a line only after a dot, so "46s hold" stays together on a narrow screen.
export function breakBetweenParts(line: string): string {
  return line
    .split(' · ')
    .map((part) => part.replaceAll(' ', '\u00a0'))
    .join('\u00a0· ');
}

// "Today, 6:12 PM", then "Tue, Dec 22, 6:12 PM", and the year instead of the weekday once it has passed.
export function formatSessionDate(date: Date, now = new Date()): string {
  const day = new Date(date);
  const time = { hour: 'numeric', minute: '2-digit' } as const;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (day.toDateString() === now.toDateString()) {
    return `Today, ${day.toLocaleTimeString(undefined, time)}`;
  }
  if (day.toDateString() === yesterday.toDateString()) {
    return `Yesterday, ${day.toLocaleTimeString(undefined, time)}`;
  }
  return day.toLocaleString(undefined, {
    ...(day.getFullYear() === now.getFullYear() ? { weekday: 'short' } : { year: 'numeric' }),
    month: 'short',
    day: 'numeric',
    ...time,
  });
}

export function isEvening(date: Date): boolean {
  return new Date(date).getHours() >= 17;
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
