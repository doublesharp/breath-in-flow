import { describe, expect, it } from 'vitest';
import { DEFAULT_BREATHING_CONFIG, type BreathingConfig } from '@breath-in-flow/shared';
import {
  formatSessionDate,
  formatSessionPattern,
  getPracticeSummary,
  practiceCaution,
  practiceLengths,
  remainingPracticeTime,
  sessionTotals,
} from '../../src/utils/practiceSummary';

function config(overrides: Partial<BreathingConfig> = {}): BreathingConfig {
  return { ...DEFAULT_BREATHING_CONFIG, ...overrides };
}

describe('formatSessionDate', () => {
  const now = new Date(2026, 0, 2, 9, 0);
  const time = { hour: 'numeric', minute: '2-digit' } as const;
  const dateTime = { month: 'short', day: 'numeric', ...time } as const;
  const clock = new Intl.DateTimeFormat(undefined, time);
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', ...dateTime });
  const year = new Intl.DateTimeFormat(undefined, { year: 'numeric', ...dateTime });

  it.each([
    [new Date(2026, 0, 2, 0, 5), 'Today, ', clock],
    [new Date(2026, 0, 1, 23, 55), 'Yesterday, ', clock],
    [new Date(2026, 0, 5, 18, 0), '', weekday],
    [new Date(2025, 11, 31, 18, 0), '', year],
  ] as const)('names a day by how near it is: %s', (date, prefix, format) => {
    expect(formatSessionDate(date, now).replace(/\s/g, ' ')).toBe(
      prefix + format.format(date).replace(/\s/g, ' ')
    );
  });
});

describe('formatSessionPattern', () => {
  it.each([
    [5, 0, 5, 0, '5s in · 5s out'],
    [3, 5, 7, 0, '3s in · 5s hold · 7s out'],
    [4, 4, 4, 4, '4s in · 4s hold · 4s out · 4s hold'],
    [4, 0, 4, 2, '4s in · 4s out · 2s hold'],
  ])(
    'formats %ss / %ss / %ss / %ss as %s',
    (inhaleTime, inhaleHoldTime, exhaleTime, exhaleHoldTime, expected) => {
      expect(
        formatSessionPattern(config({ inhaleTime, inhaleHoldTime, exhaleTime, exhaleHoldTime }))
      ).toBe(expected);
    }
  );
});

describe('practiceCaution', () => {
  it.each([
    ['fast breathing', { inhaleTime: 2, exhaleTime: 2 }],
    [
      'a four-second fractional breath',
      { inhaleTime: 1.1, inhaleHoldTime: 0.3, exhaleTime: 2.2, exhaleHoldTime: 0.4 },
    ],
    ['a hold at your own pace', { extendedHoldEnabled: true, extendedHoldMode: 'TOLERANCE' }],
    ['a long hold inside each breath', { exhaleHoldTime: 15 }],
  ] as const)('warns before %s', (_name, overrides) => {
    expect(practiceCaution(config(overrides))).toMatch(/water.*driving.*light-headed/);
  });

  it.each([
    ['box breathing', { inhaleTime: 4, inhaleHoldTime: 4, exhaleTime: 4, exhaleHoldTime: 4 }],
    ['4-7-8', { inhaleTime: 4, inhaleHoldTime: 7, exhaleTime: 8, exhaleHoldTime: 0 }],
    ['just over four seconds', { inhaleTime: 2, exhaleTime: 2.0001 }],
    ['a field being edited', { inhaleTime: NaN }],
  ])('stays quiet for %s', (_name, overrides) => {
    expect(practiceCaution(config(overrides))).toBeNull();
  });
});

describe('getPracticeSummary', () => {
  it('summarizes a finite routine from every scheduled breathing phase', () => {
    expect(
      getPracticeSummary(
        config({
          inhaleTime: 3,
          inhaleHoldTime: 1,
          exhaleTime: 5,
          exhaleHoldTime: 2,
          repetitions: 8,
          targetSets: 1,
        })
      )
    ).toEqual({ duration: '1m 28s', detail: '8 breaths · 1 set' });
  });

  it('labels an unlimited routine per set with manual rests', () => {
    expect(getPracticeSummary(config())).toEqual({
      duration: '32s / set',
      detail: '4 breaths · Open-ended · rests at your pace',
    });
  });

  it.each([
    ['INHALE', 'EXHALE', '46s'],
    ['EXHALE', 'INHALE', '42s'],
    ['INHALE', 'INHALE', '46s'],
    ['EXHALE', 'EXHALE', '38s'],
  ] as const)('counts the lead-ins for timed %s then %s holds', (first, second, duration) => {
    expect(
      getPracticeSummary(
        config({
          repetitions: 1,
          targetSets: 1,
          extendedHoldEnabled: true,
          extendedHoldType: first,
          extendedHoldMode: 'TIMED',
          extendedHoldDuration: 10,
          secondExtendedHoldEnabled: true,
          secondExtendedHoldType: second,
          secondExtendedHoldMode: 'TIMED',
          secondExtendedHoldDuration: 20,
        })
      )
    ).toEqual({ duration, detail: '1 breath · 1 set' });
  });

  it('marks tolerance holds as additional time while retaining scheduled preparation', () => {
    expect(
      getPracticeSummary(
        config({
          repetitions: 1,
          targetSets: 2,
          extendedHoldEnabled: true,
          extendedHoldType: 'INHALE',
          extendedHoldMode: 'TOLERANCE',
          secondExtendedHoldEnabled: true,
          secondExtendedHoldType: 'EXHALE',
          secondExtendedHoldMode: 'TIMED',
          secondExtendedHoldDuration: 20,
        })
      )
    ).toEqual({
      duration: '1m 12s+',
      detail: '1 breath · 2 sets · rests at your pace · holds at your pace',
    });
  });

  it('counts scheduled rests only between finite sets', () => {
    expect(
      getPracticeSummary(config({ repetitions: 1, targetSets: 3, restBetweenSetsSeconds: 7 }))
    ).toEqual({ duration: '38s', detail: '1 breath · 3 sets' });
  });

  it('labels unscheduled rests between finite sets', () => {
    expect(getPracticeSummary(config({ repetitions: 1, targetSets: 3 }))).toEqual({
      duration: '24s',
      detail: '1 breath · 3 sets · rests at your pace',
    });
  });

  it('preserves fractional scheduled seconds', () => {
    expect(
      getPracticeSummary(
        config({ inhaleTime: 1.25, exhaleTime: 2.5, repetitions: 1, targetSets: 1 })
      )
    ).toEqual({ duration: '3.75s', detail: '1 breath · 1 set' });
  });

  it('carries rounded fractional seconds into the next minute', () => {
    expect(
      getPracticeSummary(
        config({ inhaleTime: 29.9995, exhaleTime: 30, repetitions: 1, targetSets: 1 })
      )
    ).toEqual({ duration: '1m', detail: '1 breath · 1 set' });
  });

  it('formats fractional seconds cleanly after splitting out minutes', () => {
    expect(
      getPracticeSummary(
        config({ inhaleTime: 32.1, exhaleTime: 32.1, repetitions: 1, targetSets: 1 })
      )
    ).toEqual({ duration: '1m 4.2s', detail: '1 breath · 1 set' });
  });

  it('recognizes a tolerance-mode second hold', () => {
    expect(
      getPracticeSummary(
        config({
          repetitions: 1,
          targetSets: 1,
          extendedHoldEnabled: true,
          extendedHoldType: 'EXHALE',
          extendedHoldMode: 'TIMED',
          extendedHoldDuration: 10,
          secondExtendedHoldEnabled: true,
          secondExtendedHoldType: 'INHALE',
          secondExtendedHoldMode: 'TOLERANCE',
        })
      )
    ).toEqual({ duration: '22s+', detail: '1 breath · 1 set · holds at your pace' });
  });

  it('ignores both hold settings when the first hold is disabled', () => {
    expect(
      getPracticeSummary(
        config({
          repetitions: 1,
          targetSets: 1,
          extendedHoldEnabled: false,
          extendedHoldType: 'INHALE',
          extendedHoldMode: 'TOLERANCE',
          secondExtendedHoldEnabled: true,
          secondExtendedHoldType: 'INHALE',
          secondExtendedHoldMode: 'TIMED',
          secondExtendedHoldDuration: 20,
        })
      )
    ).toEqual({ duration: '8s', detail: '1 breath · 1 set' });
  });

  it('ignores second hold settings when the second hold is disabled', () => {
    expect(
      getPracticeSummary(
        config({
          repetitions: 1,
          targetSets: 1,
          extendedHoldEnabled: true,
          extendedHoldType: 'EXHALE',
          extendedHoldMode: 'TIMED',
          extendedHoldDuration: 10,
          secondExtendedHoldEnabled: false,
          secondExtendedHoldType: 'INHALE',
          secondExtendedHoldMode: 'TOLERANCE',
        })
      )
    ).toEqual({ duration: '18s', detail: '1 breath · 1 set' });
  });

  it('returns null for invalid configuration data', () => {
    expect(getPracticeSummary(config({ inhaleTime: 0 }))).toBeNull();
    expect(
      getPracticeSummary(
        config({
          extendedHoldEnabled: true,
          extendedHoldMode: 'TIMED',
          extendedHoldDuration: 0,
        })
      )
    ).toBeNull();
  });
});

describe('sessionTotals', () => {
  const set = (completedRepetitions: number, ...holds: number[]) => ({
    setNumber: 1,
    completedRepetitions,
    startedAt: new Date(),
    completedAt: new Date(),
    extendedHolds: holds.map((actualDuration) => ({
      type: 'EXHALE' as const,
      mode: 'TOLERANCE' as const,
      actualDuration,
      completedAt: new Date(),
    })),
  });
  const totals = (sets: ReturnType<typeof set>[], overrides: Partial<BreathingConfig> = {}) =>
    sessionTotals(sets, config({ inhaleTime: 4, exhaleTime: 6, targetSets: 1, ...overrides })).map(
      ({ label, value }) => `${label} ${value}`
    );

  it('counts breathing and holds, and names sets and holds only when a practice has them', () => {
    expect(totals([set(8)])).toEqual(['Time 1m 20s', 'Breaths 8']);
    expect(totals([set(1)], { targetSets: 0 })).toEqual(['Time 10s', 'Breath 1', 'Set 1']);
    expect(totals([set(3, 20.4)])).toEqual(['Time 50s', 'Breaths 3', 'Breath hold 20s']);
    expect(totals([set(3, 21, 40), set(3, 62.6)], { targetSets: 2 })).toEqual([
      'Time 3m 4s',
      'Breaths 6',
      'Sets 2',
      'Longest hold 1m 3s',
    ]);
  });

  it('counts only completed sets and includes an unfinished hold and its lead-in in elapsed time', () => {
    const partial = {
      ...set(1, 8),
      completedAt: undefined,
      partialHold: { ...set(1, 7).extendedHolds[0], type: 'INHALE' as const },
    };
    const rows = sessionTotals([partial], config({ inhaleTime: 4, exhaleTime: 6, targetSets: 3 }));
    expect(rows).toContainEqual({ label: 'Time', value: '29s' });
    expect(rows).toContainEqual({ label: 'Sets', value: '0' });
    expect(rows).toContainEqual({ label: 'Breath hold', value: '8s' });
    expect(rows).toContainEqual({ label: 'Partial hold', value: '7s' });
  });

  it.each([
    ['EXHALE', 'INHALE', 'Time 29s'], // 4 s in before the second hold
    ['INHALE', 'EXHALE', 'Time 35s'], // 4 s in before the first hold, 6 s out before the second
  ] as const)('counts the breath that leads into each hold: %s, then %s', (first, second, time) => {
    const held = set(1, 10, 5);
    const extendedHolds = held.extendedHolds.map((hold, index) => ({
      ...hold,
      type: index ? second : first,
    }));
    const [total] = sessionTotals(
      [{ ...held, extendedHolds }],
      config({ inhaleTime: 4, exhaleTime: 6, targetSets: 1 })
    );
    expect(`${total.label} ${total.value}`).toBe(time);
  });
});

describe('practice duration controls', () => {
  it('offers attainable lengths in complete breaths and keeps a custom length', () => {
    const routine = config({
      inhaleTime: 4,
      exhaleTime: 6,
      inhaleHoldTime: 2,
      targetSets: 1,
      repetitions: 8,
    });
    expect(practiceLengths(routine)).toEqual([
      { count: 5, label: '1m' },
      { count: 8, label: '1m 36s' },
      { count: 15, label: '3m' },
      { count: 25, label: '5m' },
    ]);
    expect(practiceLengths({ ...routine, targetSets: 0 })).toEqual([]);
    expect(practiceLengths({ ...routine, targetSets: 2 })).toEqual([]);
    expect(practiceLengths({ ...routine, extendedHoldEnabled: true })).toEqual([]);
    expect(
      practiceLengths(config({ inhaleTime: 1, exhaleTime: 1, targetSets: 1 })).map(
        (item) => item.count
      )
    ).toEqual([4, 30, 90]);
    expect(
      practiceLengths(config({ inhaleTime: 3.7, exhaleTime: 5.5, targetSets: 1 }))
    ).toContainEqual({ count: 7, label: '1m 4.4s' });
  });

  it('agrees with the summary at whole seconds and rounds real fractions up', () => {
    const routine = config({ inhaleTime: 1, exhaleTime: 1.1, repetitions: 10, targetSets: 1 });
    expect(getPracticeSummary(routine)?.duration).toBe('21s');
    expect(remainingPracticeTime(routine, 'INHALE', 1, 1)).toBe('21s');
    expect(remainingPracticeTime(routine, 'EXHALE', 10, 1.0001)).toBe('2s');
  });

  it('includes only the unelapsed phases and avoids guesses for open-ended sessions', () => {
    const routine = config({
      inhaleTime: 3,
      inhaleHoldTime: 2,
      exhaleTime: 4,
      exhaleHoldTime: 1,
      repetitions: 6,
      targetSets: 1,
    });
    expect(remainingPracticeTime(routine, 'INHALE', 1, 3)).toBe('1:00');
    expect(remainingPracticeTime(routine, 'INHALE_HOLD', 5, 1.1)).toBe('17s');
    expect(remainingPracticeTime(routine, 'EXHALE', 5, 2.5)).toBe('14s');
    expect(remainingPracticeTime(routine, 'EXHALE_HOLD', 6, 0.2)).toBe('1s');
    expect(remainingPracticeTime(routine, 'SESSION_COMPLETE', 6, 0)).toBeNull();
    expect(remainingPracticeTime({ ...routine, targetSets: 0 }, 'INHALE', 1, 3)).toBeNull();
    expect(
      remainingPracticeTime({ ...routine, extendedHoldEnabled: true }, 'INHALE', 1, 3)
    ).toBeNull();
  });
});
